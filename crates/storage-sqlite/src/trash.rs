use crate::{db_error, deletes, SqliteLibrary};
use discatelier_contracts::{AppError, DeletedCollection};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};

const RETENTION_SECONDS: i64 = 30 * 24 * 60 * 60;

pub(crate) fn expire(connection: &mut Connection) -> Result<(), AppError> {
    let due: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM recently_deleted WHERE deleted_at <= unixepoch() - ?1)",
            [RETENTION_SECONDS],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if !due {
        return Ok(());
    }
    let tx = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    expire_in(&tx)?;
    tx.commit().map_err(db_error)
}

fn expire_in(tx: &Transaction<'_>) -> Result<(), AppError> {
    let mut query = tx
        .prepare("SELECT copy_id FROM recently_deleted WHERE deleted_at <= unixepoch() - ?1")
        .map_err(db_error)?;
    let ids = query
        .query_map([RETENTION_SECONDS], |row| row.get::<_, String>(0))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    for id in ids {
        deletes::remove_copy(tx, &id)?;
    }
    Ok(())
}

impl SqliteLibrary {
    pub(crate) fn list_trash(&mut self) -> Result<Vec<DeletedCollection>, AppError> {
        let tx = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        expire_in(&tx)?;
        let entries = {
            let categories = discatelier_domain::categories();
            let mut query = tx.prepare(
                "SELECT d.deletion_id, w.title, e.edition_label, c.acquired_at, c.storage_location,
                        d.deleted_at, d.deleted_at + ?1, w.category_id
                 FROM recently_deleted d JOIN copies c ON c.id=d.copy_id
                 JOIN editions e ON e.id=c.edition_id JOIN works w ON w.id=e.work_id
                 ORDER BY d.deleted_at DESC, d.rowid DESC"
            ).map_err(db_error)?;
            let rows = query
                .query_map([RETENTION_SECONDS], |r| {
                    let category: String = r.get(7)?;
                    Ok(DeletedCollection {
                        deletion_id: r.get(0)?,
                        category_label: categories.iter().find(|item| item.id == category)
                            .map(|item| item.label.clone()).unwrap_or(category),
                        title: r.get(1)?,
                        edition_label: r.get(2)?,
                        acquired_at: r.get(3)?,
                        storage_location: r.get(4)?,
                        deleted_at: r.get(5)?,
                        expires_at: r.get(6)?,
                    })
                })
                .map_err(db_error)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?
        };
        tx.commit().map_err(db_error)?;
        Ok(entries)
    }

    pub(crate) fn recover_copy(&mut self, deletion_id: &str) -> Result<(), AppError> {
        let tx = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        expire_in(&tx)?;
        let changed = tx
            .execute(
                "DELETE FROM recently_deleted WHERE deletion_id=?1",
                [deletion_id],
            )
            .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        if changed == 0 {
            return Err(AppError::new(
                "not_found",
                "这套收藏已恢复或已清理，请查看最新列表。",
            ));
        }
        Ok(())
    }

    pub(crate) fn purge_selected(&mut self, deletion_ids: &[String]) -> Result<(), AppError> {
        let tx = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        for deletion in deletion_ids {
            let id: Option<String> = tx
                .query_row(
                    "SELECT copy_id FROM recently_deleted WHERE deletion_id=?1",
                    params![deletion],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db_error)?;
            if let Some(id) = id {
                deletes::remove_copy(&tx, &id)?;
            }
        }
        tx.commit().map_err(db_error)
    }
}
