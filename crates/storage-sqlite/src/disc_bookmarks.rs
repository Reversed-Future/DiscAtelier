use crate::db_error;
use discatelier_contracts::{
    cd_track, is_bluray_playlist, AppError, DiscPlaybackBinding, PlaybackRecord, BD_MENU, DVD_MENU,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use std::collections::BTreeMap;

pub(super) fn for_copy(
    db: &Connection,
    copy_id: &str,
) -> Result<Vec<DiscPlaybackBinding>, AppError> {
    let mut query = db.prepare(
        "SELECT media_token, disc_key FROM optical_bindings JOIN active_copies ON active_copies.id=optical_bindings.copy_id WHERE copy_id=?1"
    ).map_err(db_error)?;
    let mut discs = query
        .query_map([copy_id], |r| {
            let token: String = r.get(0)?;
            Ok((
                token.clone(),
                DiscPlaybackBinding {
                    media_token: token,
                    disc_key: r.get(1)?,
                    bookmark: None,
                },
            ))
        })
        .map_err(db_error)?
        .collect::<Result<BTreeMap<_, _>, _>>()
        .map_err(db_error)?;
    if discs.is_empty() {
        return Ok(vec![]);
    }
    let mut remaining = discs.len();
    // Walk newest sessions first, including older bookmarks beyond the history screen's limit.
    let mut query = db
        .prepare(
            "SELECT s.payload FROM playback_sessions s
         JOIN optical_bindings b ON b.media_token=json_extract(s.payload,'$.source.mediaToken')
         WHERE b.copy_id=?1 ORDER BY s.started_at DESC, s.rowid DESC",
        )
        .map_err(db_error)?;
    let mut rows = query.query([copy_id]).map_err(db_error)?;
    while let Some(row) = rows.next().map_err(db_error)? {
        let record: PlaybackRecord =
            serde_json::from_str(&row.get::<_, String>(0).map_err(db_error)?)
                .map_err(|_| AppError::new("history", "光盘播放记录不可读取。"))?;
        let Some(disc) = discs.get_mut(&record.source.media_token) else {
            continue;
        };
        if disc.bookmark.is_some() || (!record.completed && record.position_seconds <= 0.0) {
            continue;
        }
        let route = record.source.playlist.as_str();
        let content = match route {
            BD_MENU | DVD_MENU => record
                .dvd_title
                .is_some_and(discatelier_contracts::is_content_bookmark),
            _ => is_bluray_playlist(route) || cd_track(route).is_some(),
        };
        if content {
            disc.bookmark = Some(record);
            remaining -= 1;
            if remaining == 0 {
                break;
            }
        }
    }
    Ok(discs.into_values().collect())
}

pub(super) fn assign(
    db: &mut Connection,
    token: &str,
    copy: &str,
    key: &str,
    label: &str,
) -> Result<(), AppError> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let old: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT copy_id, disc_key FROM optical_bindings WHERE media_token=?1",
            [token],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db_error)?;
    if old.is_some_and(|(owner, slot)| owner != copy || slot.is_some_and(|v| v != key)) {
        return Err(AppError::new("binding", "这张光盘已关联到其他收藏或碟片。"));
    }
    crate::optical::save(&tx, token, copy, label, Some(key))?;
    tx.commit().map_err(db_error)
}
