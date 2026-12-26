use crate::{artwork, db_error};
use discatelier_contracts::{AppError, DiscFace, UpdateEdition};
use rusqlite::{params, Transaction};

struct StoredFace {
    index: i64,
    print: String,
    source: Option<String>,
    edit: Option<String>,
}

/// The editor supplies the final media order. Never infer a move from a title or a carrier.
pub fn sync(tx: &Transaction<'_>, request: &UpdateEdition) -> Result<(), AppError> {
    sync_faces(
        tx,
        &request.edition_id,
        &request.edition,
        request.disc_faces.as_deref(),
    )
}

pub(crate) fn sync_faces(
    tx: &Transaction<'_>,
    edition: &str,
    draft: &discatelier_domain::EditionDraft,
    faces: Option<&[Option<DiscFace>]>,
) -> Result<(), AppError> {
    let media = &draft.media;
    let mut statement = tx
        .prepare("SELECT disc_index, asset_id, source_asset_id, edit_json FROM edition_discs WHERE edition_id=?1")
        .map_err(db_error)?;
    let old = statement
        .query_map([edition], |row| {
            Ok(StoredFace {
                index: row.get(0)?,
                print: row.get(1)?,
                source: row.get(2)?,
                edit: row.get(3)?,
            })
        })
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
            return Err(AppError::new(
                "invalid_disc",
                "仅 CD、BD 和 DVD 支持保存碟面。",
            ));
        }
        let (print, source, edit) = match face {
            DiscFace::Keep {
                asset_id,
                disc_index,
            } => {
                // The same PNG can belong to two slots with different original photos.
                let mut matches = old.iter().filter(|row| {
                    row.print == *asset_id && disc_index.is_none_or(|n| row.index == n)
                });
                let row = matches.next().ok_or_else(|| {
                    AppError::new("invalid_disc", "原碟面不存在，请重新打开版本。")
                })?;
                if matches.any(|other| other.source != row.source || other.edit != row.edit) {
                    return Err(AppError::new("invalid_disc", "请指定原碟片位置。"));
                }
                (row.print.clone(), row.source.clone(), row.edit.clone())
            }
            DiscFace::Replace { data_url } => {
                (artwork::save(tx, &artwork::decode(data_url)?)?, None, None)
            }
            DiscFace::Edited {
                data_url,
                original,
                edit,
            } => {
                if !edit.valid() {
                    return Err(AppError::new("invalid_disc", "碟面矫正参数超出范围。"));
                }
                let json = serde_json::to_string(edit)
                    .map_err(|_| AppError::new("invalid_disc", "无法保存碟面矫正数据。"))?;
                let print = artwork::save(tx, &artwork::decode(data_url)?)?;
                let source = artwork::save(tx, &artwork::decode(original)?)?;
                (print, Some(source), Some(json))
            }
        };
        tx.execute(
            "INSERT INTO edition_discs(edition_id,disc_index,asset_id,source_asset_id,edit_json)
             VALUES(?1,?2,?3,?4,?5)",
            params![edition, (index + 1) as i64, print, source, edit],
        )
        .map_err(db_error)?;
    }
    artwork::release(
        tx,
        old.into_iter()
            .flat_map(|row| std::iter::once(row.print).chain(row.source)),
    )
}
