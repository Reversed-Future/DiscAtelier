use crate::db_error;
use discatelier_contracts::{AppError, EditionSource, ReplaceEditionSource};
use rusqlite::{params, Connection};

pub fn save(connection: &Connection, value: &ReplaceEditionSource) -> Result<(), AppError> {
    let edition_id = &value.request.edition_id;
    let owned_elsewhere: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM edition_sources s JOIN active_copies c ON c.edition_id=s.edition_id
         WHERE s.provider_id=?1 AND s.external_id=?2 AND s.edition_id<>?3)
         AND NOT EXISTS(SELECT 1 FROM edition_sources WHERE edition_id=?3 AND provider_id=?1 AND external_id=?2)",
        params![value.source.provider_id,value.source.external_id,edition_id], |row| row.get(0),
    ).map_err(db_error)?;
    if owned_elsewhere {
        return Err(AppError::new(
            "conflict",
            "这个发行已关联另一版本，请选择其他发行。",
        ));
    }
    clear(connection, edition_id)?;
    connection.execute("INSERT INTO edition_sources (edition_id,provider_id,external_id,fetched_at) VALUES (?1,?2,?3,?4)",
        params![edition_id,value.source.provider_id,value.source.external_id,value.source.fetched_at]).map_err(db_error)?;
    for (position, identifier) in value.identifiers.iter().enumerate() {
        connection.execute("INSERT INTO imported_identifiers (edition_id,position,namespace,kind,value,description) VALUES (?1,?2,?3,?4,?5,?6)",
            params![edition_id,(position+1) as i64,identifier.namespace,identifier.kind,identifier.value,identifier.description]).map_err(db_error)?;
    }
    Ok(())
}

pub fn detach(
    connection: &Connection,
    edition_id: &str,
    expected: &EditionSource,
) -> Result<(), AppError> {
    let matches: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM edition_sources
             WHERE edition_id=?1 AND provider_id=?2 AND external_id=?3 AND fetched_at=?4)",
            params![
                edition_id,
                expected.provider_id,
                expected.external_id,
                expected.fetched_at
            ],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if !matches {
        return Err(AppError::new(
            "conflict",
            "数据源绑定已变化，请重新打开编辑窗口。",
        ));
    }
    clear(connection, edition_id)
}

fn clear(connection: &Connection, edition_id: &str) -> Result<(), AppError> {
    connection
        .execute(
            "DELETE FROM imported_identifiers WHERE edition_id=?1",
            [edition_id],
        )
        .map_err(db_error)?;
    connection
        .execute(
            "DELETE FROM edition_sources WHERE edition_id=?1",
            [edition_id],
        )
        .map_err(db_error)?;
    Ok(())
}
