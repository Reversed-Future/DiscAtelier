mod validation;
use crate::{artwork, db_error, SqliteLibrary};
use discatelier_application::ArchiveRepository;
use discatelier_contracts::{
    AppError, ArchiveChange, ArchiveDetails, ArchiveEntry, ArchivePhoto, ArchiveRecord, CopyArchive,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};

fn invalid(message: &str) -> AppError {
    AppError::new("archive", message)
}

fn context(db: &Connection, copy: &str) -> Result<(String, i64, i64), AppError> {
    db.query_row(
        "SELECT e.id,e.revision,coalesce(v.revision,0)
      FROM active_copies c JOIN editions e ON c.edition_id=e.id
      LEFT JOIN archive_versions v ON v.edition_id=e.id WHERE c.id=?1",
        [copy],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
    .map_err(db_error)?
    .ok_or_else(|| invalid("收藏已移走，请重新打开。"))
}

fn read(
    db: &Connection,
    copy: &str,
    edition: &str,
    revision: i64,
) -> Result<CopyArchive, AppError> {
    Ok(CopyArchive {
        revision,
        entries: read_entries(db, copy, edition)?,
        custom_names: custom_names(db)?,
    })
}

// The picker reuses names from the active library, including unshared entries.
// Never transfer a different copy's quantities, condition or photo references.
fn custom_names(db: &Connection) -> Result<Vec<String>, AppError> {
    let mut stmt = db
        .prepare(
            "SELECT json_extract(a.details, '$.record.name')
             FROM archive_entries a JOIN active_copies c ON c.id = a.copy_id
             WHERE CASE WHEN json_valid(a.details) THEN
               json_extract(a.details, '$.record.kind') = 'custom'
               AND json_type(a.details, '$.record.name') = 'text' END
             UNION ALL
             SELECT t.name FROM accessory_templates t WHERE t.kind = 'custom'
             AND EXISTS (SELECT 1 FROM active_copies c WHERE c.edition_id = t.edition_id)",
        )
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(db_error)?;
    let mut names = std::collections::BTreeSet::new();
    for row in rows {
        let name = row.map_err(db_error)?;
        let name = name.trim();
        if !name.is_empty() {
            names.insert(name.to_owned());
        }
    }
    Ok(names.into_iter().collect())
}

fn read_entries(db: &Connection, copy: &str, edition: &str) -> Result<Vec<ArchiveEntry>, AppError> {
    let mut stmt = db
        .prepare("SELECT id,details FROM archive_entries WHERE copy_id=?1 ORDER BY rowid")
        .map_err(db_error)?;
    let mut entries = Vec::new();
    let mut rows = stmt.query([copy]).map_err(db_error)?;
    while let Some(r) = rows.next().map_err(db_error)? {
        let id: String = r.get(0).map_err(db_error)?;
        let mut details: ArchiveDetails =
            serde_json::from_str(&r.get::<_, String>(1).map_err(db_error)?)
                .map_err(|_| invalid("附件数据无法读取。"))?;
        let ArchiveRecord::Accessory { shared, .. } = &mut details.record;
        *shared = false;
        let mut photos = Vec::new();
        let mut display = None;
        let mut images = db.prepare("SELECT role,asset_id FROM archive_photos WHERE copy_id=?1 AND entry_id=?2 ORDER BY position").map_err(db_error)?;
        let mut images = images.query(params![copy, id]).map_err(db_error)?;
        while let Some(image) = images.next().map_err(db_error)? {
            let photo = ArchivePhoto {
                asset_id: Some(image.get(1).map_err(db_error)?),
                data_url: None,
            };
            match image.get::<_, String>(0).map_err(db_error)?.as_str() {
                "attachment" => photos.push(photo),
                "display" if display.is_none() => display = Some(photo),
                _ => return Err(invalid("附件照片类型无效。")),
            }
        }
        entries.push(ArchiveEntry {
            id,
            details,
            photos,
            display,
        });
    }
    // A shared checklist supplies defaults, never the other owner's actual
    // quantities, condition, notes or photographs.
    let mut stmt=db.prepare("SELECT id,kind,name,expected FROM accessory_templates WHERE edition_id=?1 ORDER BY rowid").map_err(db_error)?;
    let mut rows = stmt.query([edition]).map_err(db_error)?;
    while let Some(r) = rows.next().map_err(db_error)? {
        let id: String = r.get(0).map_err(db_error)?;
        if let Some(entry) = entries.iter_mut().find(|e| e.id == id) {
            let ArchiveRecord::Accessory { shared, .. } = &mut entry.details.record;
            *shared = true;
        } else {
            entries.push(ArchiveEntry {
                id,
                photos: vec![],
                display: None,
                details: ArchiveDetails {
                    display_edit: None,
                    condition: String::new(),
                    notes: String::new(),
                    record: ArchiveRecord::Accessory {
                        kind: r.get(1).map_err(db_error)?,
                        name: r.get(2).map_err(db_error)?,
                        expected: r.get(3).map_err(db_error)?,
                        quantity: 0,
                        state: "unknown".into(),
                        shared: true,
                    },
                },
            });
        }
    }
    Ok(entries)
}

fn photo_ids(
    tx: &Transaction<'_>,
    copy: &str,
    entry: Option<&str>,
) -> Result<Vec<String>, AppError> {
    tx.prepare("SELECT DISTINCT asset_id FROM archive_photos WHERE copy_id=?1 AND (?2 IS NULL OR entry_id=?2)")
        .map_err(db_error)?.query_map(params![copy,entry],|row|row.get(0)).map_err(db_error)?
        .collect::<Result<_,_>>().map_err(db_error)
}

fn release(tx: &Transaction<'_>, ids: Vec<String>) -> Result<(), AppError> {
    for id in ids {
        tx.execute(
            "DELETE FROM assets WHERE id=?1
          AND NOT EXISTS(SELECT 1 FROM editions WHERE cover_asset_id=?1)
          AND NOT EXISTS(SELECT 1 FROM edition_discs WHERE asset_id=?1)
          AND NOT EXISTS(SELECT 1 FROM archive_photos WHERE asset_id=?1)",
            [id],
        )
        .map_err(db_error)?;
    }
    Ok(())
}
pub(crate) fn purge(tx: &Transaction<'_>, copy: &str) -> Result<(), AppError> {
    let ids = photo_ids(tx, copy, None)?;
    tx.execute("DELETE FROM archive_entries WHERE copy_id=?1", [copy])
        .map_err(db_error)?;
    release(tx, ids)
}

fn store_photos(
    tx: &Transaction<'_>,
    copy: &str,
    entry: &ArchiveEntry,
    old: &[String],
) -> Result<(), AppError> {
    tx.execute(
        "DELETE FROM archive_photos WHERE copy_id=?1 AND entry_id=?2",
        params![copy, entry.id],
    )
    .map_err(db_error)?;
    // The display never consumes one of the twelve original-photo slots.
    let originals = entry
        .photos
        .iter()
        .enumerate()
        .map(|(i, photo)| (i as i64, "attachment", photo));
    let display = entry.display.iter().map(|photo| (-1, "display", photo));
    for (position, role, photo) in originals.chain(display) {
        let asset = match (&photo.asset_id, &photo.data_url) {
            (Some(id), None) if old.contains(id) => id.clone(),
            (None, Some(url)) => artwork::save(
                tx,
                &artwork::decode(url).map_err(|e| invalid(&e.message.replace("封面", "照片")))?,
            )?,
            _ => return Err(invalid("附件照片已变化，请重新打开。")),
        };
        if role == "display"
            && !tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM assets WHERE id=?1 AND media_type='image/png')",
                    [&asset],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(db_error)?
        {
            return Err(invalid("附件展示图需要 PNG 格式。"));
        }
        tx.execute("INSERT INTO archive_photos(copy_id,entry_id,position,role,asset_id) VALUES(?1,?2,?3,?4,?5)",
            params![copy,entry.id,position,role,asset]).map_err(db_error)?;
    }
    Ok(())
}

pub(crate) fn create_entries(
    tx: &Transaction<'_>,
    copy: &str,
    edition: &str,
    entries: &[ArchiveEntry],
) -> Result<(), AppError> {
    if entries.is_empty() {
        return Ok(());
    }
    let mut ids = std::collections::HashSet::new();
    for entry in entries {
        if !ids.insert(&entry.id) || tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM accessory_templates WHERE edition_id=?1 AND id=?2)",
            params![edition, entry.id], |r| r.get::<_, bool>(0),
        ).map_err(db_error)? {
            return Err(invalid("新增附件编号重复。"));
        }
        store_entry(tx, copy, edition, entry, false)?;
    }
    bump_revision(tx, edition)
}

fn bump_revision(tx: &Transaction<'_>, edition: &str) -> Result<(), AppError> {
    tx.execute(
        "INSERT INTO archive_versions(edition_id,revision) VALUES(?1,1)
         ON CONFLICT(edition_id) DO UPDATE SET revision=revision+1",
        [edition],
    )
    .map_err(db_error)?;
    Ok(())
}

fn store_entry(
    tx: &Transaction<'_>,
    copy: &str,
    edition: &str,
    entry: &ArchiveEntry,
    remove: bool,
) -> Result<(), AppError> {
    let old = photo_ids(tx, copy, Some(&entry.id))?;
    if remove {
        tx.execute(
            "DELETE FROM archive_entries WHERE copy_id=?1 AND id=?2",
            params![copy, entry.id],
        )
        .map_err(db_error)?;
    } else {
        validation::entry(entry)?;
        let details =
            serde_json::to_string(&entry.details).map_err(|_| invalid("无法保存附件。"))?;
        tx.execute(
            "INSERT INTO archive_entries(copy_id,id,details) VALUES(?1,?2,?3)
          ON CONFLICT(copy_id,id) DO UPDATE SET details=excluded.details",
            params![copy, entry.id, details],
        )
        .map_err(db_error)?;
        store_photos(tx, copy, entry, &old)?;
    }
    let ArchiveRecord::Accessory {
        kind,
        name,
        expected,
        shared,
        ..
    } = &entry.details.record;
    if *shared && !remove {
        tx.execute("INSERT INTO accessory_templates(edition_id,id,kind,name,expected) VALUES(?1,?2,?3,?4,?5)
          ON CONFLICT(edition_id,id) DO UPDATE SET kind=excluded.kind,name=excluded.name,expected=excluded.expected",
          params![edition,entry.id,kind,name,expected]).map_err(db_error)?;
    } else {
        tx.execute(
            "DELETE FROM accessory_templates WHERE edition_id=?1 AND id=?2",
            params![edition, entry.id],
        )
        .map_err(db_error)?;
    }
    release(tx, old)
}

impl ArchiveRepository for SqliteLibrary {
    fn archive_names(&self) -> Result<Vec<String>, AppError> {
        custom_names(&self.connection)
    }

    fn archive(&self, copy: &str) -> Result<CopyArchive, AppError> {
        let (edition, _, revision) = context(&self.connection, copy)?;
        read(&self.connection, copy, &edition, revision)
    }
    fn save_archive(&mut self, change: ArchiveChange) -> Result<CopyArchive, AppError> {
        let tx = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        let ArchiveChange {
            copy_id: copy,
            edition_revision,
            revision,
            entry,
            remove,
        } = change;
        let (edition, current, version) = context(&tx, &copy)?;
        if version != revision || current != edition_revision {
            return Err(invalid("版本或附件已变化，请重新打开收藏后再编辑。"));
        }
        if remove
            && !read_entries(&tx, &copy, &edition)?
                .iter()
                .any(|row| row.id == entry.id)
        {
            return Err(invalid("附件已变化，请重新打开。"));
        }
        store_entry(&tx, &copy, &edition, &entry, remove)?;
        bump_revision(&tx, &edition)?;
        let result = read(&tx, &copy, &edition, revision + 1)?;
        tx.commit().map_err(db_error)?;
        Ok(result)
    }
}

pub(crate) fn validate_stored(db: &Connection) -> Result<(), AppError> {
    let mut stmt=db.prepare("SELECT DISTINCT c.id,c.edition_id FROM copies c WHERE EXISTS(SELECT 1 FROM archive_entries a WHERE a.copy_id=c.id) OR EXISTS(SELECT 1 FROM accessory_templates t WHERE t.edition_id=c.edition_id)").map_err(db_error)?;
    let mut rows = stmt.query([]).map_err(db_error)?;
    while let Some(row) = rows.next().map_err(db_error)? {
        let copy: String = row.get(0).map_err(db_error)?;
        let edition: String = row.get(1).map_err(db_error)?;
        for entry in read_entries(db, &copy, &edition)? {
            validation::entry(&entry)?;
        }
    }
    Ok(())
}
