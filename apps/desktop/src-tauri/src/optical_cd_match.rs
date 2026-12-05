use discatelier_application::LibraryService;
use discatelier_contracts::{AppError, LibraryQuery, OpticalBinding};
use discatelier_storage::SqliteLibrary;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscEvidence {
    pub token: String,
    pub disc_id: String,
    releases: Vec<ReleaseCredit>,
}

impl DiscEvidence {
    pub fn has_releases(&self) -> bool {
        !self.releases.is_empty()
    }
}

#[derive(Deserialize)]
struct ReleaseCredit {
    barcode: Option<String>,
    title: String,
    artist: String,
}

fn text_key(value: &str) -> String {
    value
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn compact_barcode(value: &str) -> String {
    value.split_whitespace().collect()
}

pub fn associate(
    service: &mut LibraryService<SqliteLibrary>,
    disc: &DiscEvidence,
) -> Result<(Option<OpticalBinding>, bool), AppError> {
    let Some(first) = disc.releases.first() else {
        return Ok((None, false));
    };
    if let Some(link) = service.optical_binding(&disc.token)? {
        let changed = service.receive_recognized_cd(
            &disc.token,
            &link.copy_id,
            &link.label,
            link.disc_key.as_deref(),
        )?;
        return Ok((Some(link), changed));
    }
    let title = text_key(&first.title);
    let artist = text_key(&first.artist);
    if title.is_empty()
        || artist.is_empty()
        || disc
            .releases
            .iter()
            .skip(1)
            .any(|r| text_key(&r.title) != title || text_key(&r.artist) != artist)
    {
        return Ok((None, false));
    }
    let copies = service
        .list(LibraryQuery {
            category_id: "music".into(),
            status: None,
            query: String::new(),
        })?
        .copies;
    let barcodes: Vec<String> = disc
        .releases
        .iter()
        .filter_map(|r| r.barcode.as_deref())
        .map(compact_barcode)
        .filter(|code| !code.is_empty())
        .collect();
    let mut strong = Vec::new();
    let mut weak = Vec::new();
    for copy in &copies {
        if !matches!(copy.copy.status.as_str(), "owned" | "transit")
            || !copy.edition.media.iter().any(|m| m.carrier_id == "cd")
            || text_key(&copy.edition.title) != title
            || text_key(&copy.edition.creator) != artist
        {
            continue;
        }
        let code = compact_barcode(&copy.edition.barcode);
        if code.is_empty() || barcodes.is_empty() {
            weak.push(copy);
        } else if barcodes.contains(&code) {
            strong.push(copy);
        }
    }
    let matches = if strong.is_empty() { weak } else { strong };
    let [copy] = matches.as_slice() else {
        return Ok((None, false));
    };

    let discs = service.edition_discs(&copy.edition_id)?;
    let mut cd_keys = discs.iter().filter(|d| {
        discatelier_application::physical_discs::number(&d.key, &copy.edition.media)
            .and_then(|n| copy.edition.media.get(n - 1))
            .is_some_and(|m| m.carrier_id == "cd")
    });
    let first_key = cd_keys.next().map(|d| d.key.as_str());
    let only_one_cd = copy
        .edition
        .media
        .iter()
        .filter(|m| m.carrier_id == "cd")
        .count()
        == 1;
    let key = if only_one_cd && cd_keys.next().is_none() {
        first_key
    } else {
        None
    };
    let changed = service.receive_recognized_cd(&disc.token, &copy.id, &first.title, key)?;
    Ok((service.optical_binding(&disc.token)?, changed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn library() -> (tempfile::TempDir, LibraryService<SqliteLibrary>) {
        let directory = tempfile::tempdir().unwrap();
        let service = LibraryService::new(SqliteLibrary::open(directory.path()).unwrap());
        (directory, service)
    }

    fn disc() -> DiscEvidence {
        serde_json::from_value(json!({
            "token":"test-audio","discId":"test-id",
            "releases":[
                {"title":"結束バンド","artist":"結束バンド","barcode":"4534530140937"},
                {"title":"結束バンド","artist":"結束バンド","barcode":"4534530148742"}
            ]
        }))
        .unwrap()
    }

    fn add(
        service: &mut LibraryService<SqliteLibrary>,
        status: &str,
        barcode: &str,
        carrier: &str,
    ) -> String {
        service.create(serde_json::from_value(json!({
            "requestId":uuid::Uuid::new_v4().to_string(),
            "edition":{"categoryId":"music","title":"結束バンド","creator":"結束バンド","editionLabel":carrier,
                "barcode":barcode,"catalogNumber":"","media":[{"carrierId":carrier,"label":carrier}]},
            "existingEditionId":null,"copy":{"status":status,"acquiredAt":"2024-12-01","amountMinor":1234,
                "currency":"CNY","seller":"店铺","purchaseUrl":"","storageLocation":"","notes":"备注"}
        })).unwrap()).unwrap()
    }

    fn copies(service: &LibraryService<SqliteLibrary>) -> Vec<discatelier_contracts::LibraryCopy> {
        service
            .list(LibraryQuery {
                category_id: "music".into(),
                status: None,
                query: String::new(),
            })
            .unwrap()
            .copies
    }

    #[test]
    fn unique_transit_barcode_is_received_once_and_purchase_is_preserved() {
        let (_dir, mut service) = library();
        let id = add(&mut service, "transit", "4 534530 140937", "cd");
        add(&mut service, "transit", "0000000000001", "cd");
        add(&mut service, "wanted", "4534530140937", "cd");
        add(&mut service, "transit", "4534530140937", "bd");
        let before = copies(&service);
        let (binding, changed) = associate(&mut service, &disc()).unwrap();
        assert!(changed);
        assert_eq!(binding.unwrap().copy_id, id);
        assert!(!associate(&mut service, &disc()).unwrap().1);
        for entry in copies(&service) {
            let old = before.iter().find(|c| c.id == entry.id).unwrap();
            let mut expected = old.copy.clone();
            if entry.id == id {
                expected.status = "owned".into();
            }
            assert_eq!(
                serde_json::to_value(entry.copy).unwrap(),
                serde_json::to_value(expected).unwrap()
            );
            assert_eq!(entry.revision, old.revision + i64::from(entry.id == id));
        }
    }

    #[test]
    fn ambiguous_editions_or_copies_wait_for_manual_binding() {
        let (_dir, mut service) = library();
        add(&mut service, "owned", "4534530140937", "cd");
        let transit = add(&mut service, "transit", "4534530148742", "cd");
        assert!(associate(&mut service, &disc()).unwrap().0.is_none());
        assert!(service.optical_binding(&disc().token).unwrap().is_none());
        service
            .save_optical_binding(&disc().token, &transit, "确认关联")
            .unwrap();
        assert!(associate(&mut service, &disc()).unwrap().1);
        assert_eq!(
            service
                .optical_binding(&disc().token)
                .unwrap()
                .unwrap()
                .label,
            "确认关联"
        );
    }

    #[test]
    fn identical_in_transit_copies_require_a_choice() {
        let (_dir, mut service) = library();
        let first = add(&mut service, "transit", "4534530140937", "cd");
        let item = copies(&service).pop().unwrap();
        service
            .create(
                serde_json::from_value(json!({
                    "requestId":uuid::Uuid::new_v4().to_string(), "edition":null,
                    "existingEditionId":item.edition_id, "copy":item.copy
                }))
                .unwrap(),
            )
            .unwrap();
        assert_eq!(item.id, first);
        assert!(associate(&mut service, &disc()).unwrap().0.is_none());
        assert!(copies(&service).iter().all(|c| c.copy.status == "transit"));
    }

    #[test]
    fn consistent_credits_can_match_without_barcode() {
        let (_dir, mut service) = library();
        add(&mut service, "transit", "", "cd");
        let mut evidence = disc();
        evidence.releases[1].title = "Another album".into();
        assert!(associate(&mut service, &evidence).unwrap().0.is_none());
        assert!(associate(&mut service, &disc()).unwrap().1);
    }
}
