use discatelier_domain::{CopyDraft, Descriptor, EditionDraft};
mod video;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
pub use video::*;
mod purchase_rate;
pub use purchase_rate::YenPurchaseRate;
mod backup_management;
mod archives;
mod disc_edit;
pub use disc_edit::*;
pub use archives::*;
mod local_media;
pub use local_media::*;
pub use backup_management::*;
mod song_links;
pub use song_links::*;
mod supplements;
pub use supplements::*;
mod music_albums;
pub use music_albums::*;
mod game_details;
pub use game_details::*;
mod content;
pub use content::*;
mod models;
pub use models::*;
mod metadata;
pub use metadata::*;
mod imports;
pub use imports::*;
mod optical;
pub use optical::*;
mod cd_metadata;
pub use cd_metadata::*;
mod playback;
pub use playback::*;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantHistoryEntry {
    pub id: String,
    pub title: String,
    pub updated_at: String,
}

/// Largest cover image, in bytes, accepted for an asset, shared by providers and storage.
///
/// NetEase artwork may use the full limit; the manual picker and other providers
/// keep smaller limits of their own.
pub const MAX_COVER_BYTES: u64 = 15 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCopy {
    pub request_id: String,
    pub edition: Option<EditionDraft>,
    pub existing_edition_id: Option<String>,
    pub copy: CopyDraft,
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub model_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub physical: Option<crate::PhysicalDraft>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum CoverChange {
    Keep,
    Remove,
    Replace {
        #[serde(rename = "dataUrl")]
        data_url: String,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum DiscFace {
    Keep {
        #[serde(rename = "assetId")]
        asset_id: String,
        #[serde(default, rename = "discIndex", skip_serializing_if = "Option::is_none")]
        disc_index: Option<i64>,
    },
    Replace { #[serde(rename = "dataUrl")] data_url: String },
    Edited {
        #[serde(rename = "dataUrl")]
        data_url: String,
        original: String,
        edit: Box<DiscEdit>,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateEdition {
    /// Parallel to edition.media. None keeps the existing layout, null entries clear a slot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disc_faces: Option<Vec<Option<DiscFace>>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub purchases: Vec<PurchaseEdit>,
    pub request_id: String,
    pub edition_id: String,
    pub expected_revision: i64,
    pub edition: EditionDraft,
    pub cover: CoverChange,
    #[serde(default)]
    pub model: ModelChange,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedCollection {
    pub deletion_id: String,
    pub category_label: String,
    pub title: String,
    pub edition_label: String,
    pub acquired_at: String,
    pub storage_location: String,
    pub deleted_at: i64,
    pub expires_at: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteCopy {
    pub request_id: String,
    pub id: String,
    pub expected_revision: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PurchaseEdit {
    pub id: String,
    pub expected_revision: i64,
    pub copy: CopyDraft,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateCopy {
    pub request_id: String,
    pub id: String,
    pub expected_revision: i64,
    pub copy: CopyDraft,
}
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TagMatchMode {
    #[default]
    Any,
    All,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LibraryQuery {
    pub category_id: String,
    pub status: Option<String>,
    pub query: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscAsset {
    pub disc_index: i64,
    pub asset_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_asset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edit: Option<Box<DiscEdit>>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCopy {
    pub id: String,
    pub edition_id: String,
    pub edition_revision: i64,
    pub edition_copy_count: i64,
    pub cover_asset_id: Option<String>,
    #[serde(default)]
    pub disc_assets: Vec<DiscAsset>,
    pub model_asset_id: Option<String>,
    pub model_title: Option<String>,
    pub revision: i64,
    pub added_at: String,
    pub edition: EditionDraft,
    pub copy: CopyDraft,
    pub source: Option<EditionSource>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySnapshot {
    pub copies: Vec<LibraryCopy>,
    pub tag_options: Vec<String>,
    pub artist_options: Vec<String>,
    pub categories: Vec<Descriptor>,
    pub carriers: Vec<Descriptor>,
    /// Decimal minor-unit strings avoid JavaScript aggregate rounding.
    pub amounts: BTreeMap<String, String>,
    pub owned_count: usize,
    pub medium_count: usize,
    pub unpriced_count: usize,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
}
type ErrorObserver = fn(&AppError, &'static std::panic::Location<'static>);
static ERROR_OBSERVER: std::sync::OnceLock<ErrorObserver> = std::sync::OnceLock::new();
impl AppError {
    /// The desktop host supplies diagnostics. Other hosts need no logging dependency.
    pub fn observe_errors(observer: ErrorObserver) {
        let _ = ERROR_OBSERVER.set(observer);
    }
    #[track_caller]
    pub fn diagnostic(code: &str, message: String) {
        if let Some(observer) = ERROR_OBSERVER.get() {
            observer(&Self { code: code.into(), message }, std::panic::Location::caller());
        }
    }
    #[track_caller]
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        let error = Self {
            code: code.into(),
            message: message.into(),
        };
        if let Some(observer) = ERROR_OBSERVER.get() {
            observer(&error, std::panic::Location::caller());
        }
        error
    }
}
impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl std::error::Error for AppError {}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub path: String,
    pub name: String,
    pub byte_length: u64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub media_files: i64,
    pub legacy_media: bool,
    pub token: String,
    pub copies: i64,
    pub editions: i64,
    pub assets: i64,
    pub models: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum ModelChange {
    #[default]
    Keep,
    Remove,
    Replace {
        text: String,
    },
    Prepared {
        token: String,
    },
}
