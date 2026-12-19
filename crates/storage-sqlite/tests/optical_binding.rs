use discatelier_application::LibraryService;
use discatelier_contracts::CreateCopy;
use discatelier_domain::{CopyDraft, EditionDraft, MediumDraft};
use discatelier_storage::SqliteLibrary;
use uuid::Uuid;

fn draft() -> CreateCopy {
    CreateCopy {
        request_id: Uuid::new_v4().to_string(),
        existing_edition_id: None,
        cover: None,
        model: None,
        model_token: None,
        physical: None,
        edition: Some(EditionDraft {
            tags: Vec::new(),
            category_id: "video".into(),
            title: "光盘关联测试".into(),
            creator: "创作者".into(),
            edition_label: "测试版".into(),
            barcode: Uuid::new_v4().to_string(),
            catalog_number: "OPT-1".into(),
            media: vec![MediumDraft {
                carrier_id: "bd".into(),
                label: "TEST_DISC".into(),
            }],
        }),
        copy: CopyDraft {
            sale: None,
            status: "owned".into(),
            acquired_at: "".into(),
            amount_minor: None,
            currency: "CNY".into(),
            seller: "".into(),
            purchase_url: "".into(),
            storage_location: "".into(),
            notes: "".into(),
        },
    }
}

#[test]
fn optical_binding_is_upserted_and_removed() {
    let dir = tempfile::Builder::new()
        .prefix("discatelier-optical-binding-")
        .tempdir()
        .unwrap();
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let copy_id = service.create(draft()).unwrap();
    assert!(service.optical_binding("token-1").unwrap().is_none());
    service
        .save_optical_binding("token-1", &copy_id, "TEST_DISC")
        .unwrap();
    let binding = service.optical_binding("token-1").unwrap().unwrap();
    assert_eq!(binding.copy_id, copy_id);
    assert_eq!(binding.title, "光盘关联测试");
    assert_eq!(binding.label, "TEST_DISC");
    service
        .save_optical_binding("token-1", &copy_id, "UPDATED_DISC")
        .unwrap();
    assert_eq!(
        service.optical_binding("token-1").unwrap().unwrap().label,
        "UPDATED_DISC"
    );
    assert!(service
        .save_optical_binding("token-2", "missing-copy", "X")
        .is_err());
    service.remove_optical_binding("token-1").unwrap();
    assert!(service.optical_binding("token-1").unwrap().is_none());
}

#[test]
fn disc_binding_validates_key_supports_correction_and_survives_reopen() {
    use discatelier_contracts::{EditionContent, LibraryQuery};
    let dir = tempfile::tempdir().unwrap();
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let mut request = draft();
    request.edition.as_mut().unwrap().media = vec![
        MediumDraft {
            carrier_id: "cd".into(),
            label: "CD".into(),
        },
        MediumDraft {
            carrier_id: "bd".into(),
            label: "BD1".into(),
        },
        MediumDraft {
            carrier_id: "bd".into(),
            label: "BD2".into(),
        },
    ];
    let copy_id = service.create(request).unwrap();
    let item = service
        .list(LibraryQuery {
            category_id: "video".into(),
            status: None,
            query: String::new(),
        })
        .unwrap()
        .copies
        .remove(0);
    let tracks = serde_json::from_value(serde_json::json!([
        {"title":"CD", "type_":"heading"}, {"title":"Song", "position":"CD-1"},
        {"title":"Live one", "type_":"heading"}, {"title":"Opening", "position":"BD1-1"},
        {"title":"Live two", "type_":"heading"}, {"title":"Opening", "position":"BD2-1"}
    ]))
    .unwrap();
    service
        .save_edited_content(
            &item.edition_id,
            &EditionContent {
                tracks,
                ..Default::default()
            },
        )
        .unwrap();
    service
        .save_optical_disc_binding("disc", &copy_id, "BD", Some("BD1"))
        .unwrap();
    assert_eq!(
        service
            .optical_binding("disc")
            .unwrap()
            .unwrap()
            .disc_label
            .as_deref(),
        Some("Disc 2. Live one")
    );
    assert!(service
        .save_optical_disc_binding("disc", &copy_id, "BD", Some("BD3"))
        .is_err());
    assert_eq!(
        service
            .optical_binding("disc")
            .unwrap()
            .unwrap()
            .disc_key
            .as_deref(),
        Some("BD1")
    );
    service
        .save_optical_disc_binding("disc", &copy_id, "BD", Some("BD2"))
        .unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let saved = service.optical_binding("disc").unwrap().unwrap();
    assert_eq!(saved.disc_key.as_deref(), Some("BD2"));
    assert_eq!(saved.disc_label.as_deref(), Some("Disc 3. Live two"));
    service
        .save_optical_binding("disc", &copy_id, "BD")
        .unwrap();
    assert!(service
        .optical_binding("disc")
        .unwrap()
        .unwrap()
        .disc_key
        .is_none());
}

#[test]
fn schema_fifteen_binding_is_preserved_and_backed_up_before_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let copy_id = service.create(draft()).unwrap();
    service
        .save_optical_binding("old-disc", &copy_id, "OLD")
        .unwrap();
    drop(service);
    let connection = rusqlite::Connection::open(dir.path().join("library.sqlite3")).unwrap();
    connection.execute_batch("DROP TABLE IF EXISTS edition_discs; DROP TABLE tag_presets; DROP TABLE edition_tags; DROP TABLE local_media; DROP VIEW active_copies; DROP TABLE recently_deleted; DROP TABLE yen_purchase_rates; DROP TABLE video_edition_chapter_links; ALTER TABLE optical_bindings DROP COLUMN disc_key; ALTER TABLE optical_bindings DROP COLUMN disc_label; DELETE FROM schema_migrations WHERE version>=16; PRAGMA user_version=15;").unwrap();
    drop(connection);
    let service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let saved = service.optical_binding("old-disc").unwrap().unwrap();
    assert_eq!(saved.copy_id, copy_id);
    assert_eq!(saved.label, "OLD");
    assert!(saved.disc_key.is_none());
    let backups: Vec<_> = std::fs::read_dir(dir.path().join("backups"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(backups.len(), 1);
    let backup = rusqlite::Connection::open(&backups[0]).unwrap();
    assert_eq!(
        backup
            .pragma_query_value::<u32, _>(None, "user_version", |row| row.get(0))
            .unwrap(),
        15
    );
    let saved_id: String = backup
        .query_row(
            "SELECT copy_id FROM optical_bindings WHERE media_token='old-disc'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(saved_id, copy_id);
}

#[test]
fn per_disc_bookmarks_survive_restarts_menu_visits_and_unrelated_history() {
    use discatelier_contracts::PlaybackRecord;
    let dir = tempfile::tempdir().unwrap().keep();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut create = draft();
    let media = &mut create.edition.as_mut().unwrap().media;
    media.push(MediumDraft {
        carrier_id: "bd".into(),
        label: "特典 1".into(),
    });
    media.push(MediumDraft {
        carrier_id: "bd".into(),
        label: "特典 2".into(),
    });
    let copy = service.create(create).unwrap();
    let other = service.create(draft()).unwrap();
    service
        .assign_playback_disc("feature", &copy, "manual:1", "本编")
        .unwrap();
    service
        .save_optical_binding("bonus", &copy, "特典")
        .unwrap();
    let make = |session: &str,
                token: &str,
                route: &str,
                title: Option<i32>,
                pos: f64,
                day: u32|
     -> PlaybackRecord {
        let stamp = format!("2026-11-{day:02}T10:00:00Z");
        serde_json::from_value(serde_json::json!({
          "sessionId":session,"source":{"mediaToken":token,"mountPoint":"F:","label":token,"playlist":route},
          "title":"制作访谈","startedAt":stamp,"updatedAt":stamp,"phase":"stopped","positionSeconds":pos,
          "durationSeconds":800.0,"watchedSeconds":pos,"completed":false,"selectedAudio":null,"dvdTitle":title
        })).unwrap()
    };
    service
        .save_playback(&make("movie", "feature", "00002.mpls", None, 60.0, 1))
        .unwrap();
    service
        .save_playback(&make("bonus-title", "bonus", "bd-menu", Some(14), 194.0, 2))
        .unwrap();
    service
        .save_playback(&make("menu-only", "bonus", "bd-menu", None, 0.0, 3))
        .unwrap();
    service
        .save_playback(&make("title-loading", "bonus", "bd-menu", Some(2), 0.0, 3))
        .unwrap();
    for i in 0..105 {
        service
            .save_playback(&make(
                &format!("music-{i}"),
                "album",
                "netease-song:42",
                None,
                5.0,
                4,
            ))
            .unwrap();
    }
    assert_eq!(service.playback_history().unwrap().len(), 100);
    assert!(service
        .disc_bookmarks(&copy)
        .unwrap()
        .iter()
        .any(|b| b.media_token == "bonus" && b.disc_key.is_none()));
    service
        .assign_playback_disc("bonus", &copy, "manual:3", "特典")
        .unwrap();
    assert!(service
        .assign_playback_disc("bonus", &copy, "manual:1", "本编")
        .is_err());
    assert!(service
        .assign_playback_disc("bonus", &other, "manual:1", "本编")
        .is_err());
    let backup = service.backup().unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let p = service.prepare_restore(backup).unwrap();
    service.restore(p.token).unwrap();
    let discs = service.disc_bookmarks(&copy).unwrap();
    assert_eq!(discs.len(), 2);
    let bonus = discs
        .iter()
        .find(|b| b.disc_key.as_deref() == Some("manual:3"))
        .unwrap()
        .bookmark
        .as_ref()
        .unwrap();
    assert_eq!(
        (
            bonus.dvd_title,
            bonus.position_seconds,
            bonus.title.as_str()
        ),
        (Some(14), 194.0, "制作访谈")
    );
    let main = discs
        .iter()
        .find(|b| b.disc_key.as_deref() == Some("manual:1"))
        .unwrap()
        .bookmark
        .as_ref()
        .unwrap();
    assert_eq!(
        (main.source.playlist.as_str(), main.position_seconds),
        ("00002.mpls", 60.0)
    );
    assert!(service.disc_bookmarks(&other).unwrap().is_empty());
}

#[test]
fn history_resolves_each_sources_collection_without_an_inserted_disc() {
    use discatelier_contracts::{LibraryQuery, PlaybackSource};
    let dir = tempfile::tempdir().unwrap();
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let copy = service.create(draft()).unwrap();
    let item = service.list(LibraryQuery {
        category_id: "video".into(), status: None, query: String::new(),
    }).unwrap().copies.remove(0);
    service.save_optical_binding("token-1", &copy, "VOLUME").unwrap();
    for (mount, token, playlist) in [
        (copy.as_str(), "local-video", "local:film.mkv"),
        (item.edition_id.as_str(), "album", "netease-song:12"),
        ("F:", "token-1", "bd-menu"),
    ] {
        let source = PlaybackSource {
            mount_point: mount.into(), media_token: token.into(), playlist: playlist.into(), label: "VOLUME".into(),
        };
        let name = service.playback_collection(&source).unwrap().unwrap().0;
        assert_eq!(name, item.edition.title);
    }
}

#[test]
fn music_set_binds_each_cd_before_tracks_are_catalogued() {
    let dir = tempfile::tempdir().unwrap();
    let mut service = LibraryService::new(SqliteLibrary::open(dir.path()).unwrap());
    let mut create = draft();
    let edition = create.edition.as_mut().unwrap();
    edition.category_id = "music".into();
    edition.media = ["cd", "dvd", "cd"]
        .map(|carrier| MediumDraft {
            carrier_id: carrier.into(),
            label: carrier.into(),
        })
        .to_vec();
    let copy = service.create(create).unwrap();
    for (token, key) in [("first-cd", "manual:1"), ("second-cd", "manual:3")] {
        service
            .assign_playback_disc(token, &copy, key, "CD")
            .unwrap();
    }
    assert_eq!(service.disc_bookmarks(&copy).unwrap().len(), 2);
    assert!(service
        .assign_playback_disc("first-cd", &copy, "manual:3", "CD")
        .is_err());
}
