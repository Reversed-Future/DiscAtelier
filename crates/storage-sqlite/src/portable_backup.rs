use crate::{db_error, io_error, local_media, media_relocation, SqliteLibrary};
use discatelier_contracts::AppError;
use rusqlite::{params, Connection};
use std::path::Path;

impl SqliteLibrary {
    pub(crate) fn create_portable_backup(&self) -> Result<String, AppError> {
        let directory = self.directory.join("backups");
        std::fs::create_dir_all(&directory).map_err(io_error)?;
        let name = format!(
            "DiscAtelier-{}-{}.atelierbackup",
            chrono::Utc::now().format("%Y%m%d-%H%M%S"),
            uuid::Uuid::new_v4()
        );
        let path = directory.join(name);
        self.export_snapshot(&path)?;
        Ok(path.to_string_lossy().into_owned())
    }

    pub(crate) fn export_snapshot(&self, path: &Path) -> Result<(), AppError> {
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("atelierbackup"))
        {
            return Err(AppError::new(
                "backup",
                "请选择 .atelierbackup 迁移包的保存位置。",
            ));
        }
        let parent = path
            .parent()
            .ok_or_else(|| AppError::new("backup", "请选择保存目录。"))?;
        let temp = tempfile::Builder::new()
            .suffix(".partial")
            .tempfile_in(parent)
            .map_err(io_error)?;
        let mut db = Connection::open(temp.path()).map_err(db_error)?;
        crate::recovery::copy(&self.connection, &mut db)?;
        db.pragma_update(None, "journal_mode", "DELETE")
            .map_err(db_error)?;
        let tx = db.transaction().map_err(db_error)?;
        let paths = local_media::rows(&tx)?
            .into_iter()
            .filter(|r| r.identity.is_none() && !r.pending)
            .map(|r| r.binding.path)
            .collect::<std::collections::HashSet<_>>();
        for path in paths {
            if let Some(id) = media_relocation::identify(Path::new(&path)) {
                tx.execute("UPDATE local_media SET file_size=?,fingerprint=? WHERE path=? AND fingerprint IS NULL",params![id.size,id.fingerprint,path]).map_err(db_error)?;
            }
        }
        tx.commit().map_err(db_error)?;
        db.close().map_err(|(_, e)| db_error(e))?;
        temp.as_file().sync_all().map_err(io_error)?;
        temp.persist(path).map_err(|e| io_error(e.error))?;
        Ok(())
    }
}
