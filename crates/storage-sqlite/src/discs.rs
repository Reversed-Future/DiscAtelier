use crate::{artwork, db_error};
use discatelier_contracts::{AppError, DiscFace, UpdateEdition};
use rusqlite::{params, Transaction};

/// The editor supplies the final media order. Never infer a move from a title or a carrier.
pub fn sync(tx: &Transaction<'_>, request: &UpdateEdition) -> Result<(), AppError> {
    sync_faces(tx, &request.edition_id, &request.edition, request.disc_faces.as_deref())
}

pub(crate) fn sync_faces(
    tx: &Transaction<'_>,
    edition: &str,
    draft: &discatelier_domain::EditionDraft,
    faces: Option<&[Option<DiscFace>]>,
) -> Result<(), AppError> {
    let media = &draft.media;
    let mut statement = tx
        .prepare("SELECT asset_id FROM edition_discs WHERE edition_id=?1")
        .map_err(db_error)?;
    let old = statement
        .query_map([edition], |row| row.get::<_, String>(0))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    let Some(faces) = faces else {
        if !old.is_empty() {
            let mut slots = tx
                .prepare("SELECT carrier_id FROM media WHERE edition_id=?1 ORDER BY position")
                .map_err(db_error)?;
            let carriers = slots
                .query_map([edition], |row| row.get::<_, String>(0))
                .map_err(db_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(db_error)?;
            if carriers.iter().ne(media.iter().map(|m| &m.carrier_id)) {
                return Err(AppError::new("invalid_disc", "更改载体时请一并确认碟面。"));
            }
        }
        return Ok(());
    };
    if faces.len() != media.len() {
        return Err(AppError::new("invalid_disc", "碟面与载体数量不一致。"));
    }
    tx.execute("DELETE FROM edition_discs WHERE edition_id=?1", [edition])
        .map_err(db_error)?;
    for (index, face) in faces.iter().enumerate() {
        let Some(face) = face else { continue };
        if !matches!(media[index].carrier_id.as_str(), "cd" | "bd" | "dvd") {
            return Err(AppError::new("invalid_disc", "仅 CD、BD 和 DVD 支持保存碟面。"));
        }
        let id = match face {
            DiscFace::Keep { asset_id } if old.contains(asset_id) => asset_id.clone(),
            DiscFace::Keep { .. } => {
                return Err(AppError::new(
                    "invalid_disc",
                    "原碟面不存在，请重新打开版本。",
                ))
            }
            DiscFace::Replace { data_url } => artwork::save(tx, &artwork::decode(data_url)?)?,
        };
        tx.execute(
            "INSERT INTO edition_discs(edition_id,disc_index,asset_id) VALUES(?1,?2,?3)",
            params![edition, (index + 1) as i64, id],
        )
        .map_err(db_error)?;
    }
    for id in old {
        tx.execute(
            "DELETE FROM assets WHERE id=?1
            AND NOT EXISTS(SELECT 1 FROM archive_photos WHERE asset_id=?1)
            AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)
            AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)",
            [id],
        )
        .map_err(db_error)?;
    }
    Ok(())
}
