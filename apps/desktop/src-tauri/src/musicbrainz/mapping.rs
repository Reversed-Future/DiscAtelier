use discatelier_contracts::*;
use discatelier_integration_http::error;
use serde::Deserialize;

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "kebab-case")]
pub struct Response {
    pub count: Option<u64>,
    pub releases: Vec<Release>,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub struct Release {
    pub id: String,
    title: String,
    #[serde(default)]
    artist_credit: Vec<Credit>,
    #[serde(default)]
    label_info: Vec<Label>,
    #[serde(default)]
    media: Vec<Medium>,
    #[serde(default)]
    genres: Vec<Name>,
    release_group: Option<Group>,
    cover_art_archive: Option<Artwork>,
    barcode: Option<String>,
    date: Option<String>,
    country: Option<String>,
    disambiguation: Option<String>,
}
#[derive(Deserialize)]
struct Artwork {
    front: bool,
}
#[derive(Deserialize)]
struct Name {
    name: String,
}
#[derive(Deserialize)]
struct Credit {
    name: String,
    #[serde(default)]
    joinphrase: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
struct Label {
    label: Option<Name>,
    catalog_number: Option<String>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "kebab-case", default)]
struct Group {
    primary_type: Option<String>,
    secondary_types: Vec<String>,
    genres: Vec<Name>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct Medium {
    format: Option<String>,
    title: Option<String>,
    tracks: Vec<Track>,
    position: Option<u16>,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
struct Track {
    title: String,
    number: String,
    length: Option<u64>,
    #[serde(default)]
    artist_credit: Vec<Credit>,
}

pub fn mbid(id: &str) -> Result<String, AppError> {
    uuid::Uuid::try_parse(id)
        .ok()
        .filter(|v| !v.is_nil() && v.hyphenated().to_string().eq_ignore_ascii_case(id))
        .map(|v| v.to_string())
        .ok_or_else(|| error("请输入有效的 MusicBrainz 发行 MBID。"))
}
fn artist(credits: &[Credit]) -> String {
    credits
        .iter()
        .map(|c| format!("{}{}", c.name, c.joinphrase))
        .collect()
}
fn cover_url(id: &str, size: u16) -> String {
    format!("https://coverartarchive.org/release/{id}/front-{size}")
}
impl Release {
    pub fn summary(self) -> Result<SearchResult<String>, AppError> {
        let id = mbid(&self.id)?;
        let creator = artist(&self.artist_credit);
        Ok(SearchResult {
            thumb: if self.cover_art_archive.is_some_and(|a| !a.front) {
                String::new()
            } else {
                cover_url(&id, 250)
            },
            cover_image: String::new(),
            title: if creator.is_empty() {
                self.title
            } else {
                format!("{creator} – {}", self.title)
            },
            catno: self
                .label_info
                .into_iter()
                .filter_map(|l| l.catalog_number)
                .collect::<Vec<_>>()
                .join(" / "),
            format: self.media.into_iter().filter_map(|m| m.format).collect(),
            year: self.date.unwrap_or_default(),
            country: self.country.unwrap_or_default(),
            kind: "release".into(),
            id,
        })
    }

    pub fn details(mut self) -> Result<MetadataRelease<String>, AppError> {
        let id = mbid(&self.id)?;
        let images = if self.cover_art_archive.is_some_and(|a| a.front) {
            vec![ReleaseImage {
                kind: "primary".into(),
                uri: cover_url(&id, 500),
                uri150: cover_url(&id, 250),
            }]
        } else {
            vec![]
        };
        let group = self.release_group.unwrap_or_default();
        let descriptions: Vec<_> = group
            .primary_type
            .into_iter()
            .chain(group.secondary_types)
            .collect();
        let creator = artist(&self.artist_credit);
        let mut formats = vec![];
        let mut tracklist = vec![];
        self.media.sort_by_key(|medium| medium.position);
        if self.media.len() > 99 {
            return Err(error("当前每套最多支持 99 张载体。"));
        }
        for (index, medium) in self.media.into_iter().enumerate() {
            let disc_number = Some((index + 1) as u16);
            let raw = medium.format.unwrap_or_default();
            let (name, detail) = match raw.as_str() {
                "CD-R" => ("CDr", ""),
                "DVD-Video" | "DVD-Audio" => ("DVD", raw.as_str()),
                "12\" Vinyl" | "7\" Vinyl" | "10\" Vinyl" => ("Vinyl", raw.as_str()),
                "" => ("未知载体", ""),
                _ => (raw.as_str(), ""),
            };
            let title = medium.title.unwrap_or_default();
            formats.push(ReleaseFormat {
                name: name.into(),
                qty: "1".into(),
                descriptions: descriptions.clone(),
                text: [detail, &title]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" · "),
            });
            if !title.is_empty() {
                tracklist.push(ReleaseTrack {
                    title,
                    disc_number,
                    heading_kind: Some("disc".into()),
                    position: String::new(),
                    duration: String::new(),
                    type_: "heading".into(),
                    sub_tracks: vec![],
                    extraartists: vec![],
                });
            }
            for track in medium.tracks {
                let name = artist(&track.artist_credit);
                let extraartists = if !name.is_empty() && name != creator {
                    vec![ReleaseCredit {
                        name,
                        role: "演出".into(),
                        ..Default::default()
                    }]
                } else {
                    vec![]
                };
                tracklist.push(ReleaseTrack {
                    title: track.title,
                    disc_number,
                    heading_kind: None,
                    position: track.number,
                    duration: track
                        .length
                        .map(|ms| {
                            let s = (ms / 1000) + u64::from(ms % 1000 >= 500);
                            format!("{}:{:02}", s / 60, s % 60)
                        })
                        .unwrap_or_default(),
                    type_: "track".into(),
                    sub_tracks: vec![],
                    extraartists,
                });
            }
        }
        let labels: Vec<_> = self
            .label_info
            .into_iter()
            .map(|l| ReleaseLabel {
                name: l.label.map(|n| n.name).unwrap_or_default(),
                catno: l.catalog_number.unwrap_or_default(),
            })
            .collect();
        let companies = labels
            .iter()
            .filter(|l| !l.name.is_empty())
            .map(|l| ReleaseCompany {
                name: l.name.clone(),
                catno: l.catno.clone(),
                entity_type_name: "厂牌".into(),
            })
            .collect();
        let mut genres = vec![];
        for genre in self.genres.into_iter().chain(group.genres) {
            if !genres.contains(&genre.name) {
                genres.push(genre.name);
            }
        }
        Ok(MetadataRelease {
            id,
            title: self.title,
            artists: vec![ReleaseArtist {
                name: creator,
                anv: String::new(),
                join: String::new(),
            }],
            country: self.country.unwrap_or_default(),
            released: self.date.unwrap_or_default(),
            formats,
            labels,
            tracklist,
            images,
            companies,
            identifiers: self
                .barcode
                .filter(|b| !b.is_empty())
                .map(|value| ReleaseIdentifier {
                    kind: "Barcode".into(),
                    value,
                    description: String::new(),
                })
                .into_iter()
                .collect(),
            genres,
            styles: vec![],
            extraartists: vec![],
            notes: self.disambiguation.unwrap_or_default(),
        })
    }
}
