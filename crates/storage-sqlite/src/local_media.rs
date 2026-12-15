use crate::{db_error, io_error, media_relocation, SqliteLibrary};
use discatelier_application::MediaRepository;
use discatelier_contracts::{AppError, MediaBinding, MediaIdentity, StoredMedia};
use rusqlite::{params, Connection};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

pub const MAX_BINDINGS: usize = 20_000;
pub fn error(text: &str) -> AppError {
    AppError::new("local-files", text)
}

fn validate(b: &MediaBinding) -> Result<(), AppError> {
    if b.copy_id.trim().is_empty()
        || b.copy_id.len() > 100
        || b.path.len() > 4096
        || !media_relocation::is_media_path(Path::new(&b.path))
        || b.lyrics_path.as_ref().is_some_and(|path| {
            path.len() > 4096
                || !media_relocation::is_audio(Path::new(&b.path))
                || !media_relocation::is_lyrics_path(Path::new(path))
        })
        || b.label.chars().count() > 500
        || b.disc.as_ref().is_some_and(|v| v.chars().count() > 100)
        || [b.episode, b.track]
            .into_iter()
            .flatten()
            .any(|v| !(1..=9999).contains(&v))
    {
        return Err(error("本地音视频关联字段无效。"));
    }
    Ok(())
}

pub(crate) fn rows(db: &Connection) -> Result<Vec<StoredMedia>, AppError> {
    let mut q = db.prepare("SELECT copy_id,path,label,episode,track,disc,file_size,fingerprint,pending,lyrics_path FROM local_media ORDER BY copy_id,path LIMIT 20001").map_err(db_error)?;
    let result = q
        .query_map([], |r| {
            let size: Option<i64> = r.get(6)?;
            Ok(StoredMedia {
                binding: MediaBinding {
                    copy_id: r.get(0)?,
                    path: r.get(1)?,
                    label: r.get(2)?,
                    episode: r.get(3)?,
                    track: r.get(4)?,
                    disc: r.get(5)?,
                    lyrics_path: r.get(9)?,
                },
                identity: match size {
                    Some(size) => Some(MediaIdentity {
                        size,
                        fingerprint: r.get(7)?,
                    }),
                    None => None,
                },
                pending: r.get(8)?,
            })
        })
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    if result.len() > MAX_BINDINGS {
        return Err(error("本地文件关联数量超过限制。"));
    }
    Ok(result)
}

pub(crate) fn validate_stored(db: &Connection) -> Result<(), AppError> {
    for row in rows(db)? {
        validate(&row.binding)?;
        if row.identity.is_some_and(|v| {
            v.size < 0
                || v.fingerprint.len() != 64
                || !v.fingerprint.bytes().all(|b| b.is_ascii_hexdigit())
        }) {
            return Err(error("备份中的媒体文件指纹无效。"));
        }
    }
    Ok(())
}

fn insert(db: &Connection, row: &StoredMedia) -> Result<(), AppError> {
    let b = &row.binding;
    db.execute("INSERT INTO local_media(copy_id,path,label,episode,track,disc,file_size,fingerprint,pending,lyrics_path) VALUES(?,?,?,?,?,?,?,?,?,?)",
        params![b.copy_id,b.path,b.label,b.episode,b.track,b.disc,row.identity.as_ref().map(|v|v.size),row.identity.as_ref().map(|v|&v.fingerprint),row.pending,b.lyrics_path]).map_err(db_error)?;
    Ok(())
}

fn copy_ids(db: &Connection, active: bool) -> Result<HashSet<String>, AppError> {
    let sql = if active {
        "SELECT id FROM active_copies"
    } else {
        "SELECT id FROM copies"
    };
    let mut q = db.prepare(sql).map_err(db_error)?;
    let ids = q
        .query_map([], |r| r.get(0))
        .map_err(db_error)?
        .collect::<Result<_, _>>()
        .map_err(db_error)?;
    Ok(ids)
}

pub(crate) fn import_sidecar(db: &Connection, path: &Path) -> Result<usize, AppError> {
    if std::fs::metadata(path).map_err(io_error)?.len() > 128 * 1024 * 1024 {
        return Err(error("旧版关联文件过大。"));
    }
    let bindings: Vec<MediaBinding> = serde_json::from_reader(std::io::BufReader::new(
        std::fs::File::open(path).map_err(io_error)?,
    ))
    .map_err(|_| error("无法读取旧版 local-files.json 的音视频关联。"))?;
    if bindings.len() > MAX_BINDINGS {
        return Err(error("本地文件关联数量超过限制。"));
    }
    let ids = copy_ids(db, false)?;
    let mut n = 0;
    for b in bindings {
        if ids.contains(&b.copy_id) {
            validate(&b)?;
            insert(
                db,
                &StoredMedia {
                    binding: b,
                    identity: None,
                    pending: false,
                },
            )?;
            n += 1;
        }
    }
    Ok(n)
}

pub(crate) fn inherit_links(live: &Connection, staged: &mut Connection) -> Result<(), AppError> {
    let ids = copy_ids(staged, false)?;
    let tx = staged.transaction().map_err(db_error)?;
    for row in rows(live)? {
        if ids.contains(&row.binding.copy_id) {
            insert(&tx, &row)?;
        }
    }
    tx.commit().map_err(db_error)
}

impl MediaRepository for SqliteLibrary {
    fn media_rows(&self) -> Result<Vec<StoredMedia>, AppError> {
        rows(&self.connection)
    }

    fn active_bindings(&self) -> Result<Vec<MediaBinding>, AppError> {
        let ids = copy_ids(&self.connection, true)?;
        Ok(self
            .media_rows()?
            .into_iter()
            .filter(|r| !r.pending && ids.contains(&r.binding.copy_id))
            .map(|r| r.binding)
            .collect())
    }

    fn save_bindings(&mut self, bindings: Vec<MediaBinding>) -> Result<(), AppError> {
        let tx = self.connection.transaction().map_err(db_error)?;
        let ids = copy_ids(&tx, true)?;
        let old: HashMap<_, _> = rows(&tx)?
            .into_iter()
            .map(|r| ((r.binding.copy_id.clone(), r.binding.path.clone()), r))
            .collect();
        let mut seen = HashSet::new();
        let retained = old
            .values()
            .filter(|r| r.pending || !ids.contains(&r.binding.copy_id))
            .count();
        if bindings.len() + retained > MAX_BINDINGS {
            return Err(error("本地文件关联数量超过限制。"));
        }
        tx.execute(
            "DELETE FROM local_media WHERE pending=0 AND copy_id IN (SELECT id FROM active_copies)",
            [],
        )
        .map_err(db_error)?;
        for b in bindings {
            validate(&b)?;
            if !ids.contains(&b.copy_id) {
                return Err(error("收藏已改变，请重新打开本地文件。"));
            }
            let key = (b.copy_id.clone(), b.path.clone());
            if !seen.insert(key.clone()) {
                return Err(error("同一个收藏重复关联了同一个文件。"));
            }
            let id = match old.get(&key) {
                Some(prev) if !prev.pending => prev.identity.clone(),
                _ => {
                    let identity = media_relocation::identify(Path::new(&b.path))
                        .ok_or_else(|| error("无法读取所选音视频文件。"))?;
                    tx.execute(
                        "DELETE FROM local_media WHERE copy_id=? AND path=?",
                        params![b.copy_id, b.path],
                    )
                    .map_err(db_error)?;
                    Some(identity)
                }
            };
            insert(
                &tx,
                &StoredMedia {
                    binding: b,
                    identity: id,
                    pending: false,
                },
            )?;
        }
        tx.commit().map_err(db_error)
    }

    fn relocate_bindings(
        &mut self,
        before: &[StoredMedia],
        after: &[StoredMedia],
    ) -> Result<(), AppError> {
        let tx = self.connection.transaction().map_err(db_error)?;
        if rows(&tx)? != before || before.len() != after.len() {
            return Err(error("扫描期间关联已改变，请重新扫描。"));
        }
        let mut moves = HashMap::new();
        for (a, b) in before.iter().zip(after).filter(|(a, b)| a != b) {
            let old = &a.binding;
            tx.execute(
                "DELETE FROM local_media WHERE copy_id=? AND path=?",
                params![old.copy_id, old.path],
            )
            .map_err(db_error)?;
            if old.path != b.binding.path {
                moves.insert(
                    (old.copy_id.as_str(), old.path.as_str()),
                    b.binding.path.as_str(),
                );
            }
        }
        for (_, b) in before.iter().zip(after).filter(|(a, b)| a != b) {
            insert(&tx, b)?;
        }
        if !moves.is_empty() {
            relocate_history(&tx, &moves)?;
        }
        tx.commit().map_err(db_error)
    }

    fn attach_legacy_media(&mut self, token: &str, path: &Path) -> Result<i64, AppError> {
        let p = self
            .prepared_restore
            .as_mut()
            .ok_or_else(|| error("请先检查备份。"))?;
        p.check(&self.connection, token)?;
        if !p.legacy_media {
            return Err(error("此迁移包已包含音视频关联。"));
        }
        let tx = p.connection.transaction().map_err(db_error)?;
        tx.execute("DELETE FROM local_media", [])
            .map_err(db_error)?;
        if import_sidecar(&tx, path)? == 0 {
            return Err(error("所选 JSON 没有与这份收藏备份对应的关联。"));
        }
        let n = tx
            .query_row("SELECT count(DISTINCT path) FROM local_media", [], |r| {
                r.get(0)
            })
            .map_err(db_error)?;
        tx.commit().map_err(db_error)?;
        Ok(n)
    }

    fn export_portable(&self, path: &Path) -> Result<(), AppError> {
        self.export_snapshot(path)
    }
}

fn relocate_history(db: &Connection, moves: &HashMap<(&str, &str), &str>) -> Result<(), AppError> {
    let mut q=db.prepare("SELECT id,payload FROM playback_sessions WHERE json_extract(payload,'$.source.mediaToken') IN ('local-audio','local-video')").map_err(db_error)?;
    let records = q
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_error)?;
    for (id, payload) in records {
        let record: discatelier_contracts::PlaybackRecord =
            serde_json::from_str(&payload).map_err(|_| error("播放记录无法读取。"))?;
        if let Some(path) = record.source.playlist.strip_prefix("local:") {
            if let Some(new) = moves.get(&(record.source.mount_point.as_str(), path)) {
                db.execute("UPDATE playback_sessions SET payload=json_set(payload,'$.source.playlist',?) WHERE id=?",params![format!("local:{new}"),id]).map_err(db_error)?;
            }
        }
    }
    Ok(())
}
