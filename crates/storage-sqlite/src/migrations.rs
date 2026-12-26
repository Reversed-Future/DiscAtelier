use crate::db_error;
use discatelier_contracts::AppError;
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::path::Path;

const MIGRATIONS: [&str; 29] = [
    include_str!("../migrations/001_library.sql"),
    include_str!("../migrations/002_edition_assets.sql"),
    include_str!("../migrations/003_sources.sql"),
    include_str!("../migrations/004_models.sql"),
    include_str!("../migrations/005_playback.sql"),
    include_str!("../migrations/006_edition_content.sql"),
    include_str!("../migrations/007_supplements_assistant.sql"),
    include_str!("../migrations/008_catalog_details.sql"),
    include_str!("../migrations/009_song_links.sql"),
    include_str!("../migrations/010_music_albums.sql"),
    include_str!("../migrations/011_video_metadata.sql"),
    include_str!("../migrations/012_video_parts.sql"),
    include_str!("../migrations/013_collection_order.sql"),
    include_str!("../migrations/014_cover_size.sql"),
    include_str!("../migrations/015_optical_bindings.sql"),
    include_str!("../migrations/016_optical_disc.sql"),
    include_str!("../migrations/017_video_chapter_links.sql"),
    include_str!("../migrations/018_yen_purchase_rates.sql"),
    include_str!("../migrations/019_recently_deleted.sql"),
    include_str!("../migrations/020_local_media.sql"),
    include_str!("../migrations/021_edition_tags.sql"),
    include_str!("../migrations/022_tag_presets.sql"),
    include_str!("../migrations/023_edition_discs.sql"),
    include_str!("../migrations/024_edition_disc_faces.sql"),
    include_str!("../migrations/025_disc_index_one_based.sql"),
    include_str!("../migrations/026_local_lyrics.sql"),
    include_str!("../migrations/027_copy_archives.sql"),
    include_str!("../migrations/028_copy_sales.sql"),
    include_str!("../migrations/029_disc_edits.sql"),
];
// 0.6.6 embedded migration 22 with CRLF, 0.7.0 with LF. Only accept the
// historical digest if the embedded script still matches the released SQL.
const TAG_PRESETS_LF: &str = "7948c5a88e295a436e83a80b6c9299ee268cd755384492637bf3994d2c4bedf9";
const TAG_PRESETS_CRLF: &str = "8fd53b178b635bbf7c51ff76bd5c69faf60c02410b71889514d481365134c36a";

fn migration_checksum(number: i64, sql: &str) -> String {
    let hash = format!("{:x}", Sha256::digest(sql.as_bytes()));
    if number == 22 && hash == TAG_PRESETS_CRLF {
        return TAG_PRESETS_LF.to_owned();
    }
    hash
}

pub fn apply_staged(connection: &mut Connection) -> Result<(), AppError> {
    apply_mode(connection, None)
}
pub fn apply_live(connection: &mut Connection, directory: &Path) -> Result<(), AppError> {
    apply_mode(connection, Some(directory))
}
fn apply_mode(connection: &mut Connection, live: Option<&Path>) -> Result<(), AppError> {
    let version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(db_error)?;
    if version < 0 || version > MIGRATIONS.len() as i64 {
        return Err(AppError::new(
            "schema",
            "此数据库由更新版本创建，请使用更新的 DiscAtelier。",
        ));
    }
    if version > 0 {
        let mut statement = connection
            .prepare("SELECT version,checksum FROM schema_migrations ORDER BY version")
            .map_err(db_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(db_error)?;
        let applied = rows.collect::<Result<Vec<_>, _>>().map_err(db_error)?;
        if applied.len() != version as usize {
            return Err(AppError::new("schema", "数据库迁移记录缺失。"));
        }
        for (index, (number, checksum)) in applied.iter().enumerate() {
            let expected = migration_checksum(*number, MIGRATIONS[index]);
            let legacy =
                *number == 22 && expected == TAG_PRESETS_LF && checksum == TAG_PRESETS_CRLF;
            if *number != index as i64 + 1 || (*checksum != expected && !legacy) {
                return Err(AppError::new("schema", "数据库迁移校验失败，已停止打开。"));
            }
        }
    }
    if version == MIGRATIONS.len() as i64 {
        return Ok(());
    }
    if let Some(directory) = live.filter(|_| version > 0) {
        let backups = directory.join("backups");
        let name = format!("before-schema-{version}-{}", uuid::Uuid::new_v4());
        crate::update_backup::checked_snapshot(connection, &backups, &name).map_err(|cause| {
            AppError::new(
                "migration_backup",
                format!(
                    "升级前未能保存收藏备份，数据库升级尚未开始。请确认可以写入 {} 后重试。{}",
                    backups.display(),
                    cause.message
                ),
            )
        })?;
    }
    // Rebuilding a referenced table (cover assets) needs foreign-key checks
    // paused; every pending migration runs in one transaction and the result
    // is checked before commit.
    connection
        .pragma_update(None, "foreign_keys", "OFF")
        .map_err(db_error)?;
    let result = migrate(connection, version, live);
    connection
        .pragma_update(None, "foreign_keys", "ON")
        .map_err(db_error)?;
    result
}
fn migrate(connection: &mut Connection, version: i64, live: Option<&Path>) -> Result<(), AppError> {
    let transaction = connection.transaction().map_err(db_error)?;
    transaction.execute_batch("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL);").map_err(db_error)?;
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        let number = index as i64 + 1;
        transaction.execute_batch(sql).map_err(db_error)?;
        let checksum = migration_checksum(number, sql);
        transaction
            .execute(
                "INSERT INTO schema_migrations VALUES (?1,?2)",
                rusqlite::params![number, checksum],
            )
            .map_err(db_error)?;
        transaction
            .pragma_update(None, "user_version", number)
            .map_err(db_error)?;
    }
    if let Some(directory) = live.filter(|_| version < 20) {
        let sidecar = directory.join("local-files.json");
        if sidecar.try_exists().map_err(crate::io_error)? {
            crate::local_media::import_sidecar(&transaction, &sidecar)?;
        }
    }
    let violations: i64 = transaction
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .map_err(db_error)?;
    if violations != 0 {
        return Err(AppError::new("schema", "数据库外键校验失败，迁移已回滚。"));
    }
    transaction.commit().map_err(db_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_upgrade_keeps_the_released_schema_history() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, checksum TEXT NOT NULL)",
        )
        .unwrap();
        for (i, sql) in MIGRATIONS.iter().take(26).enumerate() {
            let version = i as i64 + 1;
            db.execute_batch(sql).unwrap();
            db.execute(
                "INSERT INTO schema_migrations VALUES (?1,?2)",
                rusqlite::params![version, migration_checksum(version, sql)],
            )
            .unwrap();
        }
        db.pragma_update(None, "user_version", 26).unwrap();
        apply_staged(&mut db).unwrap();
        apply_staged(&mut db).unwrap();
        let count: i64 = db
            .query_row("SELECT count(*) FROM archive_entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
        let version: i64 = db
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
    }

    #[test]
    fn released_tag_preset_checksums_preserve_history_and_tags() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_staged(&mut db).unwrap();
        let stored = |db: &Connection| {
            db.query_row(
                "SELECT checksum FROM schema_migrations WHERE version=22",
                [],
                |r| r.get::<_, String>(0),
            )
            .unwrap()
        };
        let lf = MIGRATIONS[21].replace("\r\n", "\n");
        let crlf = lf.replace('\n', "\r\n");
        assert_eq!(format!("{:x}", Sha256::digest(&lf)), TAG_PRESETS_LF);
        assert_eq!(format!("{:x}", Sha256::digest(&crlf)), TAG_PRESETS_CRLF);
        assert_eq!(stored(&db), TAG_PRESETS_LF);
        db.execute("INSERT INTO tag_presets(tag) VALUES ('test')", [])
            .unwrap();
        for checksum in [TAG_PRESETS_CRLF, TAG_PRESETS_LF] {
            db.execute(
                "UPDATE schema_migrations SET checksum=? WHERE version=22",
                [checksum],
            )
            .unwrap();
            apply_live(&mut db, Path::new(".")).unwrap();
            apply_staged(&mut db).unwrap();
            assert_eq!(stored(&db), checksum);
            let tag: String = db
                .query_row("SELECT tag FROM tag_presets", [], |r| r.get(0))
                .unwrap();
            assert_eq!(tag, "test");
        }
    }

    #[test]
    fn legacy_checksum_is_scoped_to_the_original_tag_migration() {
        let mut db = Connection::open_in_memory().unwrap();
        apply_staged(&mut db).unwrap();
        db.execute(
            "UPDATE schema_migrations SET checksum='modified' WHERE version=22",
            [],
        )
        .unwrap();
        assert!(apply_staged(&mut db).is_err());
        db.execute(
            "UPDATE schema_migrations SET checksum=? WHERE version IN (21,22)",
            [TAG_PRESETS_CRLF],
        )
        .unwrap();
        assert!(apply_staged(&mut db).is_err());
        assert_ne!(migration_checksum(22, "SELECT 1;"), TAG_PRESETS_LF);
    }
}
