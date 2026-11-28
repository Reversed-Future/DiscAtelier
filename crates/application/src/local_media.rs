use crate::{LibraryRepository, LibraryService};
use discatelier_contracts::{AppError, MediaBinding, StoredMedia};
use std::path::Path;

pub trait MediaRepository {
    fn media_rows(&self) -> Result<Vec<StoredMedia>, AppError>;
    fn active_bindings(&self) -> Result<Vec<MediaBinding>, AppError>;
    fn save_bindings(&mut self, bindings: Vec<MediaBinding>) -> Result<(), AppError>;
    fn relocate_bindings(
        &mut self,
        before: &[StoredMedia],
        after: &[StoredMedia],
    ) -> Result<(), AppError>;
    fn export_portable(&self, path: &Path) -> Result<(), AppError>;
    fn attach_legacy_media(&mut self, token: &str, path: &Path) -> Result<i64, AppError>;
}

impl<R: LibraryRepository + MediaRepository> LibraryService<R> {
    pub fn media_store(&mut self) -> &mut impl MediaRepository {
        &mut self.repository
    }
}
