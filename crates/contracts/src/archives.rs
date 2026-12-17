use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveDetails {
    pub condition: String,
    pub notes: String,
    pub record: ArchiveRecord,
    /// Editing instructions for the display derived from the first original.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_edit: Option<DisplayEdit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisplayEdit {
    pub correct: bool,
    pub ai: bool,
    pub corners: [DisplayPoint; 4],
    pub width: String,
    pub height: String,
    pub strokes: Vec<MaskStroke>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DisplayPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MaskStroke {
    pub restore: bool,
    pub polygon: bool,
    #[serde(default)]
    pub outside: bool,
    pub size: f64,
    pub opacity: u8,
    pub feather: u8,
    pub points: Vec<DisplayPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ArchiveRecord {
    Accessory {
        kind: String,
        name: String,
        expected: u16,
        quantity: u16,
        state: String,
        shared: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchivePhoto {
    pub asset_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveEntry {
    pub id: String,
    pub details: ArchiveDetails,
    pub photos: Vec<ArchivePhoto>,
    /// Separate PNG derived from the first original. A missing display uses that original.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<ArchivePhoto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyArchive {
    pub revision: i64,
    pub entries: Vec<ArchiveEntry>,
    pub custom_names: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveChange {
    pub copy_id: String,
    pub edition_revision: i64,
    pub revision: i64,
    pub entry: ArchiveEntry,
    pub remove: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhysicalDraft {
    #[serde(default)]
    pub disc_faces: Option<Vec<Option<crate::DiscFace>>>,
    #[serde(default)]
    pub accessories: Vec<ArchiveEntry>,
}
