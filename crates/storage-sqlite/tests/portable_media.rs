use discatelier_application::{LibraryService, MediaRepository};
use discatelier_contracts::{MediaBinding, StoredMedia};
use discatelier_storage::{
    media_relocation::{manual, plan},
    SqliteLibrary,
};
use rusqlite::Connection;
use std::{
    fs,
    path::{Path, PathBuf},
};

fn dir() -> PathBuf {
    tempfile::Builder::new()
        .prefix("atelier-portable-")
        .tempdir()
        .unwrap()
        .keep()
}
fn library(p: &Path) -> LibraryService<SqliteLibrary> {
    LibraryService::new(SqliteLibrary::open(p).unwrap())
}
fn create(s: &mut LibraryService<SqliteLibrary>) -> String {
    s.create(serde_json::from_value(serde_json::json!({
        "requestId":uuid::Uuid::new_v4().to_string(),"existingEditionId":null,
        "edition":{"categoryId":"music","title":"迁移测试","creator":"","editionLabel":"","barcode":"","catalogNumber":"","media":[{"carrierId":"cd","label":""}]},
        "copy":{"status":"owned","acquiredAt":"","amountMinor":null,"currency":"CNY","seller":"","purchaseUrl":"","storageLocation":"","notes":""},"cover":null,"model":null
    })).unwrap()).unwrap()
}
fn file(root: &Path, relative: &str, bytes: &[u8]) -> PathBuf {
    let path: PathBuf = root.join(relative).components().collect();
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, bytes).unwrap();
    path
}
fn link(id: &str, p: &Path, track: Option<i32>, episode: Option<i32>) -> MediaBinding {
    MediaBinding {
        copy_id: id.into(),
        path: p.to_str().unwrap().into(),
        label: "标题".into(),
        track,
        episode,
        disc: track.map(|_| "Disc 2".into()),
        lyrics_path: None,
    }
}
fn scan(
    s: &mut LibraryService<SqliteLibrary>,
    root: Option<&Path>,
) -> discatelier_contracts::RelocationReport {
    let before = s.media_store().media_rows().unwrap();
    let (after, report) = plan(&before, root).unwrap();
    s.media_store().relocate_bindings(&before, &after).unwrap();
    report
}
fn legacy(db: &Path) {
    let db = Connection::open(db).unwrap();
    db.execute_batch("DROP TABLE IF EXISTS edition_discs; DROP TABLE tag_presets; DROP TABLE edition_tags; DROP TABLE local_media; DELETE FROM schema_migrations WHERE version>=20; PRAGMA user_version=19;").unwrap();
}

#[test]
fn upgrading_pre_lyrics_media_keeps_bindings_and_can_back_up_an_override() {
    let root = dir();
    let mut s = library(&root);
    let id = create(&mut s);
    let song = file(&root, "music/01.flac", b"audio");
    let mut binding = link(&id, &song, Some(1), None);
    s.media_store()
        .save_bindings(vec![binding.clone()])
        .unwrap();
    drop(s);
    let db = Connection::open(root.join("library.sqlite3")).unwrap();
    db.execute_batch(
        "DROP INDEX edition_disc_source;
         ALTER TABLE edition_discs DROP COLUMN edit_json;
         ALTER TABLE edition_discs DROP COLUMN source_asset_id;
         ALTER TABLE local_media DROP COLUMN lyrics_path;
         DELETE FROM schema_migrations WHERE version>=26;
         PRAGMA user_version=25;",
    )
    .unwrap();
    drop(db);
    let mut upgraded = library(&root);
    assert_eq!(
        upgraded.media_store().active_bindings().unwrap(),
        vec![binding.clone()]
    );
    binding.lyrics_path = Some(
        file(&root, "lyrics/different.lrc", b"words")
            .to_str()
            .unwrap()
            .into(),
    );
    upgraded
        .media_store()
        .save_bindings(vec![binding.clone()])
        .unwrap();
    let mut restored = library(&dir());
    let preview = restored
        .prepare_restore(upgraded.backup().unwrap())
        .unwrap();
    restored.restore(preview.token).unwrap();
    assert_eq!(
        restored.media_store().media_rows().unwrap()[0].binding,
        binding
    );
}

#[test]
fn manual_lrc_is_scoped_to_the_copy_and_survives_reopen() {
    let root = dir();
    let mut s = library(&root);
    let a = create(&mut s);
    let b = create(&mut s);
    let song = file(&root, "music/1.flac", b"music");
    let lrc = file(&root, "words/other.lrc", b"[00:01]lyrics");
    let mut first = link(&a, &song, Some(1), None);
    let second = link(&b, &song, Some(1), None);
    first.lyrics_path = Some(lrc.to_str().unwrap().into());
    s.media_store()
        .save_bindings(vec![first.clone(), second.clone()])
        .unwrap();
    drop(s);
    let mut s = library(&root);
    let saved = s.media_store().active_bindings().unwrap();
    assert!(saved.contains(&first) && saved.contains(&second));
    first.lyrics_path = Some(song.to_str().unwrap().into());
    assert!(s.media_store().save_bindings(vec![first.clone()]).is_err());
    assert_eq!(s.media_store().active_bindings().unwrap(), saved);
    first.lyrics_path = None;
    s.media_store().save_bindings(vec![first.clone()]).unwrap();
    assert_eq!(s.media_store().active_bindings().unwrap(), vec![first]);
    assert!(lrc.exists());
}

#[test]
fn export_move_restore_tracks_chapters_missing_ambiguous_and_manual_retry() {
    let from = dir();
    let to = dir();
    let moved = dir();
    let portable = dir().join("My collection.atelierbackup");
    let mut source = library(&from);
    let music = create(&mut source);
    let video = create(&mut source);
    let song = file(&from, "old/CD2/01.flac", b"music");
    let film = file(&from, "old/BD2/bonus.mkv", b"film");
    let missing = file(&from, "old/missing.flac", b"missing");
    let duplicate = file(&from, "old/intro.mkv", b"identical");
    let saved = vec![
        link(&music, &song, Some(1), None),
        link(&video, &film, None, Some(3)),
        link(&music, &missing, Some(2), None),
        link(&video, &duplicate, None, Some(4)),
    ];
    source.media_store().save_bindings(saved).unwrap();
    source.media_store().export_portable(&portable).unwrap();
    assert!(source.backup().unwrap().ends_with(".atelierbackup"));
    assert!(source
        .backups()
        .unwrap()
        .iter()
        .any(|e| e.name.ends_with(".atelierbackup")));
    fs::rename(from.join("old"), from.join("offline")).unwrap();
    let new_song = file(&moved, "Different/Renamed.flac", b"music");
    file(&moved, "CD2/01.flac", b"wrong");
    let new_film = file(&moved, "Special/bonus.mkv", b"film");
    let chosen = file(&moved, "One/intro.mkv", b"identical");
    file(&moved, "Two/intro.mkv", b"identical");
    let mut dest = library(&to);
    let previous = create(&mut dest);
    let p = dest
        .prepare_restore(portable.to_str().unwrap().into())
        .unwrap();
    assert_eq!(p.media_files, 4);
    assert!(!p.legacy_media);
    let rollback = dest.restore(p.token).unwrap();
    let r = scan(&mut dest, Some(&moved));
    assert_eq!((r.located, r.unresolved.len()), (2, 2));
    assert!(r
        .unresolved
        .iter()
        .any(|f| f.path == duplicate.to_str().unwrap() && f.reason.contains("多个")));
    let active = dest.media_store().active_bindings().unwrap();
    assert!(active.contains(&link(&music, &new_song, Some(1), None)));
    assert!(active.contains(&link(&video, &new_film, None, Some(3))));
    let before = dest.media_store().media_rows().unwrap();
    let after = manual(&before, duplicate.to_str().unwrap(), &chosen).unwrap();
    dest.media_store()
        .relocate_bindings(&before, &after)
        .unwrap();
    assert!(dest
        .media_store()
        .relocate_bindings(&before, &after)
        .is_err());
    assert_eq!(scan(&mut dest, Some(&moved)).unresolved.len(), 1);
    drop(dest);
    let mut dest = library(&to);
    assert_eq!(dest.media_store().active_bindings().unwrap().len(), 3);
    assert_eq!(dest.media_store().media_rows().unwrap().len(), 4);
    let p = dest.prepare_restore(rollback).unwrap();
    assert_eq!((p.copies, p.media_files), (1, 0));
    dest.restore(p.token).unwrap();
    assert!(dest
        .list(discatelier_contracts::LibraryQuery {
            category_id: "music".into(),
            status: None,
            query: String::new()
        })
        .unwrap()
        .copies
        .iter()
        .any(|c| c.id == previous));
}

#[test]
fn upgrade_sidecar_once_and_import_old_database_with_optional_json() {
    let old = dir();
    let destdir = dir();
    let mut first = library(&old);
    let id = create(&mut first);
    drop(first);
    let db = old.join("library.sqlite3");
    legacy(&db);
    let snapshot = old.join("previous.sqlite3");
    fs::copy(&db, &snapshot).unwrap();
    let path = file(&old, "old/album/01.flac", b"track");
    let sidecar = old.join("local-files.json");
    let bytes = serde_json::to_vec(&[link(&id, &path, Some(1), None)]).unwrap();
    fs::write(&sidecar, &bytes).unwrap();
    let mut upgraded = library(&old);
    assert_eq!(upgraded.media_store().active_bindings().unwrap().len(), 1);
    let portable = upgraded.backup().unwrap();
    let mut dest = library(&destdir);
    let p = dest.prepare_restore(portable).unwrap();
    dest.restore(p.token).unwrap();
    assert!(dest.media_store().media_rows().unwrap()[0]
        .identity
        .is_some());
    upgraded.media_store().save_bindings(vec![]).unwrap();
    drop(upgraded);
    assert!(library(&old)
        .media_store()
        .active_bindings()
        .unwrap()
        .is_empty());
    assert_eq!(fs::read(&sidecar).unwrap(), bytes);
    let mut dest = library(&dir());
    let p = dest
        .prepare_restore(snapshot.to_str().unwrap().into())
        .unwrap();
    assert!(p.legacy_media);
    assert!(dest.backups().unwrap().is_empty());
    let p = dest
        .prepare_restore(snapshot.to_str().unwrap().into())
        .unwrap();
    assert!(dest.backups().unwrap().is_empty());
    assert_eq!(p.media_files, 0);
    assert_eq!(
        dest.media_store()
            .attach_legacy_media(&p.token, &sidecar)
            .unwrap(),
        1
    );
    let foreign = old.join("unrelated.json");
    fs::write(&foreign, b"[]").unwrap();
    assert!(dest
        .media_store()
        .attach_legacy_media(&p.token, &foreign)
        .is_err());
    dest.restore(p.token).unwrap();
    assert_eq!(dest.media_store().active_bindings().unwrap().len(), 1);
    let r = dest
        .prepare_restore(snapshot.to_str().unwrap().into())
        .unwrap();
    assert_eq!(r.media_files, 1);
    assert_eq!(dest.backups().unwrap().len(), 1);
}

#[test]
fn legacy_without_fingerprint_uses_preserved_directory_and_keeps_uncertain_files_pending() {
    let source = dir();
    let moved = dir();
    let old = source.join("album/01.flac");
    let new = file(&moved, "album/01.flac", b"x");
    file(&moved, "other/01.flac", b"y");
    let row = StoredMedia {
        binding: link("copy", &old, Some(1), None),
        pending: false,
        identity: None,
    };
    let (mapped, r) = plan(&[row], Some(&moved)).unwrap();
    assert_eq!(r.located, 1);
    assert_eq!(mapped[0].binding.path, new.to_str().unwrap());
    let row = StoredMedia {
        binding: link("copy", &source.join("unrelated/01.flac"), Some(1), None),
        pending: false,
        identity: None,
    };
    let (mapped, r) = plan(&[row], Some(&moved)).unwrap();
    assert_eq!(r.unresolved.len(), 1);
    assert!(mapped[0].pending);
}
