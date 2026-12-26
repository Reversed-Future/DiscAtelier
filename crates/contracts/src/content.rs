use crate::{AppError, MetadataRelease, ReleaseCompany, ReleaseCredit, ReleaseTrack};
use serde::{Deserialize, Serialize};

/// User-confirmed edition contents, stored independently of the live provider cache.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditionContent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game: Option<GameMetadata>,
    pub genres: Vec<String>,
    pub styles: Vec<String>,
    pub tracks: Vec<ReleaseTrack>,
    #[serde(default)]
    pub credits: Vec<ReleaseCredit>,
    #[serde(default)]
    pub companies: Vec<ReleaseCompany>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub details_loaded: bool,
}
impl<Id> From<&MetadataRelease<Id>> for EditionContent {
    fn from(release: &MetadataRelease<Id>) -> Self {
        Self {
            game: None,
            genres: release.genres.clone(),
            styles: release.styles.clone(),
            tracks: release.tracklist.clone(),
            credits: release.extraartists.clone(),
            companies: release.companies.clone(),
            notes: release.notes.clone(),
            details_loaded: true,
        }
    }
}
/// Editable, edition-specific snapshot. Identifiers are scoped to their provider.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct GameMetadata {
    pub platform: String,
    pub language: String,
    pub region: String,
    pub released: String,
    pub publisher: String,
    pub rating: String,
    pub localized_title: String,
    pub characters: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub character_cards: Vec<crate::CharacterCard>,
    pub staff: String,
    pub screenshots: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<crate::GameDetails>,
    pub cover_url: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub madb_package: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub igdb_game: String,
    pub nextmoe_work: String,
    pub nextmoe_release: String,
    pub vndb_work: String,
    pub vndb_release: String,
}

pub fn validate_content(content: &EditionContent) -> Result<(), AppError> {
    if let Some(g) = &content.game {
        let short = [
            &g.platform,
            &g.language,
            &g.region,
            &g.released,
            &g.publisher,
            &g.rating,
            &g.localized_title,
            &g.madb_package,
            &g.igdb_game,
            &g.nextmoe_work,
            &g.nextmoe_release,
            &g.vndb_work,
            &g.vndb_release,
        ];
        if short.iter().any(|v| v.len() > 4096 || v.contains('\0'))
            || [&g.characters, &g.staff]
                .iter()
                .any(|v| v.len() > 100_000 || v.contains('\0'))
            || !crate::game_details::valid_cards(&g.character_cards, &g.characters)
            || g.cover_url.len() > 2048
            || !(g.cover_url.is_empty()
                || g.cover_url.starts_with("https://images.igdb.com/igdb/image/upload/")
                || g.cover_url.starts_with("https://t.vndb.org/")
                || g.cover_url
                    .starts_with("https://image.kungal.iloveren.link/"))
            || g.details.as_ref().is_some_and(|d| !d.valid())
            || g.screenshots.len() > 1024
            || g.screenshots
                .iter()
                .any(|v| !crate::game_details::artwork(v))
        {
            return Err(AppError::new("validation", "游戏资料无效或超过保存限制。"));
        }
    }
    fn tracks(rows: &[ReleaseTrack], depth: usize, total: &mut usize) -> bool {
        *total += rows.len();
        depth <= 16
            && *total <= 10000
            && rows.iter().all(|row| {
                row.disc_number.is_none_or(|disc| (1..=99).contains(&disc))
                    && row.heading_kind.as_deref().is_none_or(|kind| {
                        ["disc", "section"].contains(&kind) && row.type_ == "heading"
                    })
                    && [&row.title, &row.position, &row.duration, &row.type_]
                        .iter()
                        .all(|text| text.len() <= 16384 && !text.contains('\0'))
                    && tracks(&row.sub_tracks, depth + 1, total)
                    && valid_credits(&row.extraartists)
            })
    }
    if content.genres.len() > 100
        || content.styles.len() > 100
        || content
            .genres
            .iter()
            .chain(&content.styles)
            .any(|text| text.len() > 1000 || text.contains('\0'))
        || !tracks(&content.tracks, 0, &mut 0)
        || !valid_credits(&content.credits)
        || content.companies.len() > 1000
        || content.companies.iter().any(|c| {
            [&c.name, &c.entity_type_name, &c.catno]
                .iter()
                .any(|v| v.len() > 16384 || v.contains('\0'))
        })
        || content.notes.len() > 100_000
    {
        return Err(AppError::new("validation", "曲目或流派资料无效。"));
    }
    Ok(())
}
fn valid_credits(rows: &[ReleaseCredit]) -> bool {
    rows.len() <= 1000
        && rows.iter().all(|c| {
            [&c.name, &c.anv, &c.role, &c.tracks]
                .iter()
                .all(|v| v.len() <= 16384 && !v.contains('\0'))
        })
}
