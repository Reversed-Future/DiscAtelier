use discatelier_application::LibraryService;
use discatelier_contracts::{PlaybackMode, PlaybackPhase, PlaybackRecord, PlaybackSource};
use discatelier_storage::SqliteLibrary;

fn record() -> PlaybackRecord {
    PlaybackRecord {
        session_id: "playback-test-session".into(),
        source: PlaybackSource {
            mount_point: "F:".into(),
            media_token: "test-medium".into(),
            playlist: "00000.mpls".into(),
            label: "Test disc".into(),
        },
        title: "Test playback".into(),
        started_at: "2026-10-21T00:00:00Z".into(),
        updated_at: "2026-10-21T00:00:10Z".into(),
        phase: PlaybackPhase::Playing,
        position_seconds: 600.0,
        duration_seconds: Some(1000.0),
        watched_seconds: 10.0,
        completed: false,
        selected_audio: Some(2),
        dvd_title: None,
        playback_mode: PlaybackMode::LocalAacs,
    }
}

#[test]
fn checkpoints_update_one_session_and_restart_preserves_position() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-playback-")
        .tempdir()
        .unwrap()
        .keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut row = record();
    service.save_playback(&row).unwrap();
    row.position_seconds = 605.0;
    row.watched_seconds = 15.0;
    service.save_playback(&row).unwrap();
    assert_eq!(service.playback_history().unwrap().len(), 1);
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.interrupt_playback().unwrap();
    let restored = service.playback_history().unwrap().remove(0);
    assert_eq!(restored.phase, PlaybackPhase::Interrupted);
    assert_eq!(restored.position_seconds, 605.0);
    assert_eq!(restored.watched_seconds, 15.0);
    assert_eq!(restored.updated_at, row.updated_at);
    assert_eq!(restored.selected_audio, Some(2));
    assert!(!restored.completed);
    service.interrupt_playback().unwrap();
    assert_eq!(service.playback_history().unwrap().len(), 1);
}

#[test]
fn dvd_title_survives_checkpoint_and_restart() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-dvd-history-")
        .tempdir()
        .unwrap()
        .keep();
    let mut row = record();
    row.source.playlist = "dvd-menu".into();
    row.dvd_title = Some(2);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.save_playback(&row).unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.interrupt_playback().unwrap();
    let restored = service.playback_history().unwrap().remove(0);
    assert_eq!(restored.dvd_title, Some(2));
    assert_eq!(restored.position_seconds, 600.0);
    assert_eq!(restored.phase, PlaybackPhase::Interrupted);
}

#[test]
fn bluray_menu_bookmark_survives_backup_and_restore() {
    let dir = tempfile::tempdir().unwrap().keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut row = record();
    row.source.playlist = "bd-menu".into();
    row.dvd_title = Some(14);
    row.phase = PlaybackPhase::Stopped;
    service.save_playback(&row).unwrap();
    let preview = service.prepare_restore(service.backup().unwrap()).unwrap();
    service.restore(preview.token).unwrap();
    let restored = service.playback_history().unwrap().remove(0);
    assert_eq!(restored.source.playlist, "bd-menu");
    assert_eq!(restored.dvd_title, Some(14));
    assert_eq!(restored.position_seconds, row.position_seconds);
}

#[test]
fn invalid_dvd_title_in_backup_is_rejected() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-dvd-restore-")
        .tempdir()
        .unwrap()
        .keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.save_playback(&record()).unwrap();
    let backup = service.backup().unwrap();
    let damaged = rusqlite::Connection::open(&backup).unwrap();
    damaged.execute(
        "UPDATE playback_sessions SET payload=json_set(payload,'$.source.playlist','dvd-menu','$.dvdTitle',0)", []
    ).unwrap();
    drop(damaged);
    assert_eq!(service.prepare_restore(backup).unwrap_err().code, "restore");
    assert_eq!(service.playback_history().unwrap()[0].dvd_title, None);
}

#[test]
fn backup_restore_keeps_history_and_terminal_records_are_not_interrupted() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-playback-")
        .tempdir()
        .unwrap()
        .keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut row = record();
    row.phase = PlaybackPhase::Stopped;
    service.save_playback(&row).unwrap();
    let backup = service.backup().unwrap();
    row.position_seconds = 900.0;
    service.save_playback(&row).unwrap();
    let preview = service.prepare_restore(backup).unwrap();
    service.restore(preview.token).unwrap();
    service.interrupt_playback().unwrap();
    let restored = service.playback_history().unwrap().remove(0);
    assert_eq!(restored.position_seconds, 600.0);
    assert_eq!(restored.watched_seconds, 10.0);
    assert_eq!(restored.phase, PlaybackPhase::Stopped);
    assert_eq!(restored.selected_audio, Some(2));
}

#[test]
fn all_playback_routes_and_legacy_fields_round_trip() {
    let from = tempfile::tempdir().unwrap().keep();
    let to = tempfile::tempdir().unwrap().keep();
    let mut source = LibraryService::new(SqliteLibrary::open(&from).unwrap());
    let mut expected = std::collections::BTreeMap::new();
    for (index, (route, title, phase)) in [
        ("dvd-menu", Some(2), PlaybackPhase::Stopped),
        ("bd-menu", Some(9999), PlaybackPhase::Paused),
        ("bd-menu", None, PlaybackPhase::Loading),
        ("00002.mpls", None, PlaybackPhase::Playing),
        ("cd-track:2", None, PlaybackPhase::Ended),
        (
            r"local:C:\media\file.flac",
            None,
            PlaybackPhase::Interrupted,
        ),
        (r"local:C:\media\file.mkv", None, PlaybackPhase::Buffering),
        ("netease-song:42", None, PlaybackPhase::Failed),
        ("00014.mpls", None, PlaybackPhase::Stopping),
    ]
    .into_iter()
    .enumerate()
    {
        let mut row = record();
        row.session_id = index.to_string();
        row.source.playlist = route.into();
        row.dvd_title = title;
        row.phase = phase;
        if route == "00002.mpls" {
            row.duration_seconds = Some(0.0);
        } else if route == "00014.mpls" {
            row.playback_mode = PlaybackMode::MakeMkvFallback;
        } else if route == "bd-menu" && title.is_none() {
            row.duration_seconds = None;
        }
        source.save_playback(&row).unwrap();
        expected.insert(row.session_id.clone(), serde_json::to_value(row).unwrap());
    }
    let backup = source.backup().unwrap();
    let db = rusqlite::Connection::open(&backup).unwrap();
    db.execute("UPDATE playback_sessions SET payload=json_remove(payload,'$.dvdTitle','$.playbackMode') WHERE id='4'", []).unwrap();
    drop(db);
    let mut dest = LibraryService::new(SqliteLibrary::open(&to).unwrap());
    let p = dest.prepare_restore(backup).unwrap();
    dest.restore(p.token).unwrap();
    let actual: std::collections::BTreeMap<_, _> = dest
        .playback_history()
        .unwrap()
        .into_iter()
        .map(|r| (r.session_id.clone(), serde_json::to_value(r).unwrap()))
        .collect();
    assert_eq!(actual, expected);
}

#[test]
fn invalid_checkpoints_leave_the_last_restorable_record_intact() {
    let dir = tempfile::tempdir().unwrap().keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let saved = record();
    service.save_playback(&saved).unwrap();
    let mut row = saved.clone();
    row.started_at = saved.updated_at.clone();
    assert!(service.save_playback(&row).is_err());
    row = saved.clone();
    row.dvd_title = Some(14);
    assert!(service.save_playback(&row).is_err());
    row = saved.clone();
    row.watched_seconds = f64::NAN;
    assert!(service.save_playback(&row).is_err());
    let p = service.prepare_restore(service.backup().unwrap()).unwrap();
    service.restore(p.token).unwrap();
    let restored = service.playback_history().unwrap();
    assert_eq!(
        serde_json::to_value(restored).unwrap(),
        serde_json::json!([saved])
    );
}

#[test]
fn malformed_history_is_rejected_before_replacing_live_library() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-playback-")
        .tempdir()
        .unwrap()
        .keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.save_playback(&record()).unwrap();
    let backup = service.backup().unwrap();
    let damaged = rusqlite::Connection::open(&backup).unwrap();
    damaged
        .execute("UPDATE playback_sessions SET payload='{}'", [])
        .unwrap();
    drop(damaged);
    assert_eq!(service.prepare_restore(backup).unwrap_err().code, "restore");
    assert_eq!(
        service.playback_history().unwrap()[0].position_seconds,
        600.0
    );
}
