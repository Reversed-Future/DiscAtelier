use crate::{LibraryRepository, LibraryService};
use discatelier_contracts::{AppError, ArchiveChange, CopyArchive};

pub trait ArchiveRepository {
    fn archive_names(&self) -> Result<Vec<String>, AppError>;
    fn archive(&self, copy_id: &str) -> Result<CopyArchive, AppError>;
    fn save_archive(&mut self, change: ArchiveChange) -> Result<CopyArchive, AppError>;
}

impl<R: LibraryRepository + ArchiveRepository> LibraryService<R> {
    pub fn archive_names(&self) -> Result<Vec<String>, AppError> {
        self.repository.archive_names()
    }
    pub fn archive(&self, copy_id: &str) -> Result<CopyArchive, AppError> {
        self.repository.archive(copy_id)
    }
    pub fn save_archive(&mut self, change: ArchiveChange) -> Result<CopyArchive, AppError> {
        self.repository.save_archive(change)
    }
}
