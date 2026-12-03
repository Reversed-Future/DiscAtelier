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

#[derive(Deserialize)]
struct ReleaseCredit {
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

pub fn associate(
    service: &mut LibraryService<SqliteLibrary>,
    disc: &DiscEvidence,
) -> Result<Option<OpticalBinding>, AppError> {
    let Some(first) = disc.releases.first() else {
        return Ok(None);
    };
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
        return Ok(None);
    }
    let copies = service
        .list(LibraryQuery {
            category_id: "music".into(),
            status: Some("owned".into()),
            query: String::new(),
        })?
        .copies;
    let mut matching = copies.iter().filter(|copy| {
        copy.edition
            .media
            .iter()
            .any(|medium| medium.carrier_id == "cd")
            && text_key(&copy.edition.title) == title
            && text_key(&copy.edition.creator) == artist
    });
    let Some(copy) = matching.next() else {
        return Ok(None);
    };
    if matching.next().is_some() {
        return Ok(None);
    }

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
    service.save_optical_disc_binding(&disc.token, &copy.id, &first.title, key)?;
    service.optical_binding(&disc.token)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recognized_cd_requires_one_owned_copy_and_consistent_credits() {
        let directory = tempfile::tempdir().unwrap();
        let mut service = LibraryService::new(SqliteLibrary::open(directory.path()).unwrap());
        let mut disc = DiscEvidence {
            token: "test-audio".into(),
            disc_id: "test-id".into(),
            releases: vec![ReleaseCredit {
                title: "We will".into(),
                artist: "結束バンド".into(),
            }],
        };
        let mut add = |artist: &str, carrier: &str, status: &str| {
            service.create(serde_json::from_value(json!({
                "requestId": uuid::Uuid::new_v4().to_string(),
                "edition": {"categoryId":"music","title":"We Will","creator":artist,"editionLabel":carrier,
                    "barcode":"","catalogNumber":"","media":[{"carrierId":carrier,"label":carrier}]},
                "existingEditionId":null, "copy":{"status":status,"acquiredAt":"","amountMinor":null,
                    "currency":"CNY","seller":"","purchaseUrl":"","storageLocation":"","notes":""}
            })).unwrap()).unwrap()
        };
        add("別の歌手", "cd", "owned");
        add("結束バンド", "bd", "owned");
        add("結束バンド", "cd", "transit");
        let id = add("結束バンド", "cd", "owned");
        let binding = associate(&mut service, &disc).unwrap().unwrap();
        assert_eq!(binding.copy_id, id);
        service.remove_optical_binding(&disc.token).unwrap();
        disc.releases.push(ReleaseCredit {
            title: "Another album".into(),
            artist: "結束バンド".into(),
        });
        assert!(associate(&mut service, &disc).unwrap().is_none());
        disc.releases.pop();
        let item = service
            .list(LibraryQuery {
                category_id: "music".into(),
                status: Some("owned".into()),
                query: String::new(),
            })
            .unwrap()
            .copies
            .into_iter()
            .find(|c| c.id == id)
            .unwrap();
        service
            .create(
                serde_json::from_value(json!({
                    "requestId":uuid::Uuid::new_v4().to_string(), "edition":null,
                    "existingEditionId":item.edition_id, "copy":item.copy
                }))
                .unwrap(),
            )
            .unwrap();
        assert!(associate(&mut service, &disc).unwrap().is_none());
        assert!(service.optical_binding(&disc.token).unwrap().is_none());
    }
}
