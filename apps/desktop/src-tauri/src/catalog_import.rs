use discatelier_contracts::{AppError, EditionContent, EditionSource, ImportedIdentifier};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

pub const MAX_AGE: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Clone)]
pub struct PreparedImport {
    pub content: EditionContent,
    pub source: EditionSource,
    pub identifiers: Vec<ImportedIdentifier>,
    pub created: Instant,
}

/// Only a native lookup can issue a token. Saving never needs the remote service.
#[derive(Default)]
pub struct Imports(Mutex<HashMap<String, PreparedImport>>);
impl Imports {
    pub fn insert(&self, prepared: PreparedImport) -> Result<String, AppError> {
        let mut items = self
            .0
            .lock()
            .map_err(|_| AppError::new("provider", "导入缓存不可用。"))?;
        items.retain(|_, item| item.created.elapsed() < MAX_AGE);
        if items.len() >= 16 {
            if let Some(key) = items
                .iter()
                .min_by_key(|(_, item)| item.created)
                .map(|(key, _)| key.clone())
            {
                items.remove(&key);
            }
        }
        let token = uuid::Uuid::new_v4().to_string();
        items.insert(token.clone(), prepared);
        Ok(token)
    }

    pub fn get(&self, token: &str) -> Result<PreparedImport, AppError> {
        self.0
            .lock()
            .map_err(|_| AppError::new("provider", "导入缓存不可用。"))?
            .get(token)
            .filter(|item| item.created.elapsed() < MAX_AGE)
            .cloned()
            .ok_or_else(|| AppError::new("expired", "资料已过期，请返回资料页重新查询。"))
    }
}
