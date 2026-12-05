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
         ORDER BY t.tag"
    ).map_err(db_error)?;
    let tags = statement.query_map([], |row| row.get(0)).map_err(db_error)?;
    tags.collect::<rusqlite::Result<_>>().map_err(db_error)
}
