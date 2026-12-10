use crate::{artwork, db_error};
use discatelier_contracts::AppError;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};

/// Save a disc-face image as an asset and attach it to an edition.
/// The image is validated/re-encoded by the same path as cover artwork.
pub fn set(connection: &mut Connection, edition_id: &str, data_url: &str) -> Result<String, AppError> {
    let image = artwork::decode(data_url)?;
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let exists: i64 = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM editions WHERE id=?1)",
            [edition_id],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if exists == 0 {
        return Err(AppError::new("not_found", "发行版本不存在"));
    }
    let old: Option<String> = transaction
        .query_row(
            "SELECT asset_id FROM edition_discs WHERE edition_id=?1",
            [edition_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    let id = artwork::save(&transaction, &image)?;
    transaction
        .execute(
            "INSERT INTO edition_discs(edition_id,asset_id) VALUES(?1,?2)
             ON CONFLICT(edition_id) DO UPDATE SET asset_id=excluded.asset_id",
            params![edition_id, id],
        )
        .map_err(db_error)?;
    if let Some(old) = old {
        if old != id {
            transaction
                .execute(
                    "DELETE FROM assets WHERE id=?1
                     AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)
                     AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)",
                    [old],
                )
                .map_err(db_error)?;
        }
    }
    transaction.commit().map_err(db_error)?;
    Ok(id)
}

pub fn remove(connection: &mut Connection, edition_id: &str) -> Result<(), AppError> {
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let old: Option<String> = transaction
        .query_row(
            "SELECT asset_id FROM edition_discs WHERE edition_id=?1",
            [edition_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    transaction
        .execute("DELETE FROM edition_discs WHERE edition_id=?1", [edition_id])
        .map_err(db_error)?;
    if let Some(id) = old {
        transaction
            .execute(
                "DELETE FROM assets WHERE id=?1
                 AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)",
                [id],
            )
            .map_err(db_error)?;
    }
    transaction.commit().map_err(db_error)?;
    Ok(())
}

pub fn read(connection: &Connection, asset_id: &str) -> Result<String, AppError> {
    artwork::read(connection, asset_id)
}
