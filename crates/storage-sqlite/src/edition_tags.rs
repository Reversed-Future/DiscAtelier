use crate::db_error;
use discatelier_contracts::AppError;
use rusqlite::{params, Connection, Transaction};
use std::collections::HashMap;

pub fn replace(tx: &Transaction, edition_id: &str, tags: &[String]) -> Result<(), AppError> {
    tx.execute("DELETE FROM edition_tags WHERE edition_id=?1", [edition_id])
        .map_err(db_error)?;
    let mut insert = tx
        .prepare("INSERT INTO edition_tags (edition_id,position,tag) VALUES (?1,?2,?3)")
        .map_err(db_error)?;
    for (position, tag) in tags.iter().enumerate() {
        insert
            .execute(params![edition_id, position as i64, tag])
            .map_err(db_error)?;
    }
    Ok(())
}

pub fn load(db: &Connection) -> Result<HashMap<String, Vec<String>>, AppError> {
    let mut statement = db
        .prepare("SELECT edition_id,tag FROM edition_tags ORDER BY edition_id,position")
        .map_err(db_error)?;
    let mut rows = statement.query([]).map_err(db_error)?;
    let mut tags = HashMap::<String, Vec<String>>::new();
    while let Some(row) = rows.next().map_err(db_error)? {
        tags.entry(row.get(0).map_err(db_error)?)
            .or_default()
            .push(row.get(1).map_err(db_error)?);
    }
    Ok(tags)
}

pub fn available(db: &Connection) -> Result<Vec<String>, AppError> {
    let mut statement = db.prepare(
        "SELECT DISTINCT t.tag FROM edition_tags t
         WHERE EXISTS (SELECT 1 FROM active_copies c WHERE c.edition_id=t.edition_id)
         UNION SELECT tag FROM tag_presets ORDER BY 1"
    ).map_err(db_error)?;
    let tags = statement.query_map([], |row| row.get(0)).map_err(db_error)?;
    tags.collect::<rusqlite::Result<_>>().map_err(db_error)
}

pub fn manage(db: &mut Connection, original: Option<&str>, replacement: Option<&str>) -> Result<Vec<String>, AppError> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(db_error)?;
    let tags = available(&tx)?;
    if replacement.is_some_and(|name| tags.iter().any(|tag| tag == name)) {
        return Err(AppError::new("validation", "该标签已存在"));
    }
    if let Some(old) = original {
        if !tags.iter().any(|tag| tag == old) {
            return Err(AppError::new("validation", "该标签已不存在，请刷新后重试"));
        }
        tx.execute("UPDATE editions SET revision=revision+1 WHERE id IN
            (SELECT t.edition_id FROM edition_tags t JOIN active_copies c ON c.edition_id=t.edition_id WHERE t.tag=?1)", [old]).map_err(db_error)?;
        if let Some(new) = replacement {
            tx.execute("UPDATE edition_tags SET tag=?2 WHERE tag=?1 AND edition_id IN (SELECT edition_id FROM active_copies)", [old, new]).map_err(db_error)?;
            tx.execute("UPDATE tag_presets SET tag=?2 WHERE tag=?1", [old, new]).map_err(db_error)?;
        } else {
            tx.execute("DELETE FROM edition_tags WHERE tag=?1 AND edition_id IN (SELECT edition_id FROM active_copies)", [old]).map_err(db_error)?;
            tx.execute("DELETE FROM tag_presets WHERE tag=?1", [old]).map_err(db_error)?;
        }
    } else if let Some(new) = replacement {
        tx.execute("INSERT INTO tag_presets(tag) VALUES (?1)", [new]).map_err(db_error)?;
    }
    let result = available(&tx)?;
    tx.commit().map_err(db_error)?;
    Ok(result)
}
