use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaBinding {
    pub copy_id: String,
    pub path: String,
    pub label: String,
    pub episode: Option<i32>,
    pub track: Option<i32>,
    pub disc: Option<String>,
    pub lyrics_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MediaIdentity {
    pub size: i64,
    pub fingerprint: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredMedia {
    pub binding: MediaBinding,
    pub identity: Option<MediaIdentity>,
    pub pending: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnresolvedMedia {
    pub path: String,
    pub label: String,
    pub reason: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelocationReport {
    pub skipped_directories: usize,
    pub located: usize,
    pub unresolved: Vec<UnresolvedMedia>,
}
