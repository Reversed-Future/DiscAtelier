use crate::{db_error, writes};
use discatelier_contracts::{AppError, DeleteCopy};
use rusqlite::{Connection, Transaction, TransactionBehavior};
use sha2::{Digest, Sha256};

type CopyRow = (String, String, Option<String>, Option<String>);

pub fn delete(connection: &mut Connection, request: &DeleteCopy) -> Result<String, AppError> {
    let payload = format!(
        "delete:{:x}",
        Sha256::digest(
            serde_json::to_vec(request).map_err(|_| AppError::new("validation", "数据编码失败"))?
        )
    );
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    if let Some(id) = writes::receipt(&transaction, &request.request_id, &payload)? {
        return Ok(id);
    }
    let changed = transaction
        .execute(
            "UPDATE copies SET revision=revision+1 WHERE id=?1 AND revision=?2
         AND id IN (SELECT id FROM active_copies WHERE id=?1)",
            rusqlite::params![request.id, request.expected_revision],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err(AppError::new(
            "conflict",
            "这条收藏已发生变化，请刷新后再删除。",
        ));
    }
    transaction.execute(
        "INSERT INTO recently_deleted(deletion_id,copy_id,deleted_at) VALUES (?1,?2,unixepoch())",
        rusqlite::params![request.request_id,request.id],
    ).map_err(db_error)?;
    writes::save_receipt(&transaction, &request.request_id, &payload, &request.id)?;
    transaction.commit().map_err(db_error)?;
    Ok(request.id.clone())
}

pub(crate) fn remove_copy(transaction: &Transaction<'_>, id: &str) -> Result<(), AppError> {
    let (edition_id, work_id, cover, model): CopyRow = transaction.query_row(
        "SELECT c.edition_id,e.work_id,e.cover_asset_id,e.model_asset_id
         FROM recently_deleted d JOIN copies c ON c.id=d.copy_id JOIN editions e ON e.id=c.edition_id WHERE c.id=?1",
        [id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))
    ).map_err(db_error)?;
    crate::archives::purge(transaction, id)?;
    transaction
        .execute("DELETE FROM purchases WHERE copy_id=?1", [id])
        .map_err(db_error)?;
    transaction
        .execute("DELETE FROM collection_order WHERE copy_id=?1", [id])
        .map_err(db_error)?;
    transaction
        .execute("DELETE FROM copies WHERE id=?1", [id])
        .map_err(db_error)?;
    let remaining: i64 = transaction
        .query_row(
            "SELECT count(*) FROM copies WHERE edition_id=?1",
            [&edition_id],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if remaining == 0 {
        delete_edition(
            transaction,
            &edition_id,
            &work_id,
            cover.as_deref(),
            model.as_deref(),
        )?;
    }
    Ok(())
}

fn delete_edition(
    transaction: &Transaction<'_>,
    edition_id: &str,
    work_id: &str,
    cover: Option<&str>,
    model: Option<&str>,
) -> Result<(), AppError> {
    // Child tables without an ON DELETE cascade are removed explicitly and in
    // dependency order before the edition row itself.
    for sql in [
        "DELETE FROM imported_identifiers WHERE edition_id=?1",
        "DELETE FROM edition_sources WHERE edition_id=?1",
        "DELETE FROM media WHERE edition_id=?1",
        "DELETE FROM edition_content WHERE edition_id=?1",
        "DELETE FROM edition_supplements WHERE edition_id=?1",
        "DELETE FROM edition_song_links WHERE edition_id=?1",
        "DELETE FROM edition_disc_albums WHERE edition_id=?1",
        "DELETE FROM edition_music_albums WHERE edition_id=?1",
        "DELETE FROM video_edition_details WHERE edition_id=?1",
        "DELETE FROM video_edition_parts WHERE edition_id=?1",
        "DELETE FROM video_edition_chapter_links WHERE edition_id=?1",
    ] {
        transaction.execute(sql, [edition_id]).map_err(db_error)?;
    }
    let discs: Vec<String> = {
        let mut statement = transaction
            .prepare("SELECT asset_id FROM edition_discs WHERE edition_id=?1")
            .map_err(db_error)?;
        let rows = statement
            .query_map([edition_id], |row| row.get(0))
            .map_err(db_error)?;
        rows.map(|row| row.map_err(db_error))
            .collect::<Result<Vec<_>, AppError>>()?
    };
    transaction
        .execute("DELETE FROM edition_discs WHERE edition_id=?1", [edition_id])
        .map_err(db_error)?;
    transaction
        .execute("DELETE FROM editions WHERE id=?1", [edition_id])
        .map_err(db_error)?;
    transaction
        .execute(
            "DELETE FROM works WHERE id=?1
             AND NOT EXISTS(SELECT 1 FROM editions WHERE work_id=?1)",
            [work_id],
        )
        .map_err(db_error)?;
    if let Some(id) = cover {
        transaction
            .execute(
                "DELETE FROM assets WHERE id=?1
            AND NOT EXISTS(SELECT 1 FROM archive_photos WHERE asset_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)",
                [id],
            )
            .map_err(db_error)?;
    }
    for id in discs {
        transaction
            .execute(
                "DELETE FROM assets WHERE id=?1
            AND NOT EXISTS(SELECT 1 FROM archive_photos WHERE asset_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)",
                [id],
            )
            .map_err(db_error)?;
    }
    if let Some(id) = model {
        transaction
            .execute(
                "DELETE FROM model_assets WHERE id=?1
                 AND NOT EXISTS(SELECT 1 FROM editions WHERE model_asset_id=?1)",
                [id],
            )
            .map_err(db_error)?;
    }
    Ok(())
}
