use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GameDetails {
    pub cast: Vec<GameCharacter>,
    pub intros: Vec<GameIntroduction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_language: Option<String>,
    pub covers: Vec<String>,
    pub restricted: Vec<String>,
    pub ratings: Vec<GameScore>,
    pub links: Vec<GameLink>,
    pub kun_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GameCharacter {
    pub name: String,
    pub translated: String,
    pub role: String,
    pub voices: Vec<String>,
    pub portrait: String,
    pub figure: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct GameIntroduction {
    pub lang: String,
    pub text: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct GameScore {
    pub site: String,
    pub score: f64,
    pub votes: Option<u64>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct GameLink {
    pub site: String,
    pub url: String,
}

pub(crate) fn artwork(value: &str) -> bool {
    value.len() <= 2048 && value.starts_with("https://image.kungal.iloveren.link/")
}

impl GameDetails {
    pub(crate) fn valid(&self) -> bool {
        let short = |v: &str| v.len() <= 4096 && !v.contains('\0');
        self.original_language
            .as_ref()
            .is_none_or(|lang| short(lang))
            && self.kun_id.len() <= 20
            && self.kun_id.bytes().all(|c| c.is_ascii_digit())
            && self.cast.len() <= 1024
            && self.cast.iter().all(|c| {
                short(&c.name)
                    && short(&c.translated)
                    && short(&c.role)
                    && c.voices.len() <= 100
                    && c.voices.iter().all(|v| short(v))
                    && (c.portrait.is_empty() || artwork(&c.portrait))
                    && (c.figure.is_empty() || artwork(&c.figure))
            })
            && self.intros.len() <= 128
            && self
                .intros
                .iter()
                .all(|i| short(&i.lang) && i.text.len() <= 100_000 && !i.text.contains('\0'))
            && self.covers.len() <= 1024
            && self.restricted.len() <= 2048
            && self
                .covers
                .iter()
                .chain(&self.restricted)
                .all(|url| artwork(url))
            && self.ratings.len() <= 128
            && self
                .ratings
                .iter()
                .all(|s| short(&s.site) && s.score.is_finite())
            && self.links.len() <= 1024
            && self.links.iter().all(|l| {
                short(&l.site)
                    && short(&l.url)
                    && (l.url.starts_with("https://") || l.url.starts_with("http://"))
            })
    }
}

/// Local display choices, aligned with the nonempty lines of the editable roster.
/// These are never accepted as provider artwork URLs.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CharacterCard {
    pub id: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translated: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voices: Option<Vec<String>>,
}

pub(crate) fn valid_cards(cards: &[CharacterCard], names: &str) -> bool {
    if cards.is_empty() {
        return true;
    }
    let mut ids = std::collections::HashSet::new();
    let mut total = 0;
    cards.len() == names.split('\n').filter(|s| !s.is_empty()).count()
        && cards.iter().all(|card| {
            let valid_text = |s: &String| s.len() <= 4096 && !s.contains('\0');
            ids.insert(card.id)
                && card.translated.as_ref().is_none_or(valid_text)
                && card
                    .voices
                    .as_ref()
                    .is_none_or(|voices| voices.len() <= 100 && voices.iter().all(valid_text))
                && matches!(
                    card.role.as_deref(),
                    None | Some("" | "main" | "secondary" | "appears")
                )
                && card.image.as_ref().is_none_or(|image| {
                    total += image.len();
                    image.len() <= 2 * 1024 * 1024
                        && total <= 8 * 1024 * 1024
                        && image
                            .strip_prefix("data:image/webp;base64,")
                            .is_some_and(|data| {
                                data.starts_with("UklGR")
                                    && data.len() >= 20
                                    && data.len() % 4 == 0
                                    && data
                                        .bytes()
                                        .all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c))
                            })
                })
        })
}
