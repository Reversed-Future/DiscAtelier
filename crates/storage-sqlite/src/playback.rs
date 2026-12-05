use crate::{db_error, SqliteLibrary};
use discatelier_application::PlaybackHistoryRepository;
use discatelier_contracts::{
    is_bluray_playlist, is_content_bookmark, AppError, PlaybackPhase, PlaybackRecord, PlaybackSource, BD_MENU,
    DVD_MENU,
};

fn valid_record(record: &PlaybackRecord) -> bool {
    let playlist = record.source.playlist.as_str();
    // Older direct-play checkpoints kept the MPLS duration even when it rounded to zero.
    let valid_duration = record.duration_seconds.is_none_or(|seconds| {
        seconds.is_finite() && (seconds > 0.0 || (seconds == 0.0 && is_bluray_playlist(playlist)))
    });
    valid_duration
        && chrono::DateTime::parse_from_rfc3339(&record.started_at).is_ok()
        && chrono::DateTime::parse_from_rfc3339(&record.updated_at).is_ok()
        && record.position_seconds.is_finite()
        && record.position_seconds >= 0.0
        && record.watched_seconds.is_finite()
        && record.watched_seconds >= 0.0
        && record.dvd_title.is_none_or(|title| {
            matches!(playlist, DVD_MENU | BD_MENU) && is_content_bookmark(title)
        })
}

pub(crate) fn validate_stored(connection: &rusqlite::Connection) -> Result<(), AppError> {
    let mut statement = connection
        .prepare("SELECT id,started_at,payload FROM playback_sessions")
        .map_err(db_error)?;
    let mut rows = statement.query([]).map_err(db_error)?;
    while let Some(row) = rows.next().map_err(db_error)? {
        let id: String = row.get(0).map_err(db_error)?;
        let started_at: String = row.get(1).map_err(db_error)?;
        let payload: String = row.get(2).map_err(db_error)?;
        let record: PlaybackRecord = serde_json::from_str(&payload)
            .map_err(|_| AppError::new("restore", "备份中的播放记录不可读取。"))?;
        if id != record.session_id || started_at != record.started_at || !valid_record(&record) {
            return Err(AppError::new("restore", "备份中的播放记录无效。"));
        }
    }
    Ok(())
}

impl PlaybackHistoryRepository for SqliteLibrary {
    fn save_playback(&mut self, record: &PlaybackRecord) -> Result<(), AppError> {
        if !valid_record(record) {
            return Err(AppError::new("history", "播放时间或光盘书签无效。"));
        }
        let payload = serde_json::to_string(record)
            .map_err(|_| AppError::new("history", "播放记录格式错误。"))?;
        let changed = self
            .connection
            .execute(
                "INSERT INTO playback_sessions(id,started_at,payload) VALUES(?1,?2,?3)
             ON CONFLICT(id) DO UPDATE SET payload=excluded.payload
             WHERE playback_sessions.started_at=excluded.started_at",
                rusqlite::params![record.session_id, record.started_at, payload],
            )
            .map_err(db_error)?;
        if changed == 0 {
            return Err(AppError::new(
                "history",
                "这条播放记录的开始时间与原记录不一致。",
            ));
        }
        Ok(())
    }
    fn playback_history(&self) -> Result<Vec<PlaybackRecord>, AppError> {
        let mut statement = self
            .connection
            .prepare("SELECT payload FROM playback_sessions ORDER BY started_at DESC LIMIT 100")
            .map_err(db_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(db_error)?)
                .map_err(|_| AppError::new("history", "播放记录不可读取。"))
        })
        .collect()
    }
    fn playback_collection(&self, source: &PlaybackSource) -> Result<Option<(String, Option<String>)>, AppError> {
        use rusqlite::OptionalExtension;
        let sql = if source.playlist.starts_with("netease-song:") {
            "SELECT w.title FROM editions e JOIN works w ON w.id=e.work_id WHERE e.id=?1"
        } else if matches!(source.media_token.as_str(), "local-audio" | "local-video") {
            "SELECT w.title FROM active_copies c JOIN editions e ON e.id=c.edition_id JOIN works w ON w.id=e.work_id WHERE c.id=?1"
        } else {
            return Ok(crate::optical::binding(&self.connection, &source.media_token)?
                .map(|binding| (binding.title, binding.disc_label)));
        };
        self.connection.prepare_cached(sql).map_err(db_error)?
            .query_row([&source.mount_point], |row| Ok((row.get(0)?, None)))
            .optional().map_err(db_error)
    }
    fn assign_playback_disc(
        &mut self,
        token: &str,
        copy: &str,
        key: &str,
        label: &str,
    ) -> Result<(), AppError> {
        crate::disc_bookmarks::assign(&mut self.connection, token, copy, key, label)
    }
    fn disc_bookmarks(
        &self,
        copy_id: &str,
    ) -> Result<Vec<discatelier_contracts::DiscPlaybackBinding>, AppError> {
        crate::disc_bookmarks::for_copy(&self.connection, copy_id)
    }
    fn interrupt_playback(&mut self) -> Result<(), AppError> {
        let mut statement=self.connection.prepare("SELECT payload FROM playback_sessions WHERE json_extract(payload,'$.phase') IN ('loading','playing','paused','buffering','stopping')").map_err(db_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        drop(statement);
        let transaction = self.connection.transaction().map_err(db_error)?;
        for row in rows {
            let mut record: PlaybackRecord = serde_json::from_str(&row)
                .map_err(|_| AppError::new("history", "播放记录不可读取。"))?;
            record.phase = PlaybackPhase::Interrupted;
            let payload = serde_json::to_string(&record)
                .map_err(|_| AppError::new("history", "播放记录格式错误。"))?;
            transaction
                .execute(
                    "UPDATE playback_sessions SET payload=?1 WHERE id=?2",
                    rusqlite::params![payload, record.session_id],
                )
                .map_err(db_error)?;
        }
        transaction.commit().map_err(db_error)
    }
}
