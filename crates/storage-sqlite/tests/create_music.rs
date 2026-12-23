use discatelier_application::LibraryService;
use discatelier_contracts::*;
use discatelier_storage::SqliteLibrary;
use rusqlite::Connection;

fn directory() -> std::path::PathBuf {
    tempfile::Builder::new()
        .prefix("discatelier-create-music-")
        .tempdir()
        .unwrap()
        .keep()
}
fn request() -> CreateCopy {
    serde_json::from_value(serde_json::json!({
        "requestId":uuid::Uuid::new_v4().to_string(),
        "edition":{"categoryId":"music","title":"Private edition","creator":"Artist","editionLabel":"Handmade","barcode":"","catalogNumber":"LOCAL-1","media":[{"carrierId":"cd","label":"Physical disc"}]},
        "existingEditionId":null,
        "copy":{"status":"owned","acquiredAt":"","amountMinor":2000,"currency":"CNY","seller":"Artist","purchaseUrl":"","storageLocation":"Shelf","notes":"Keep purchase"}
    })).unwrap()
}
fn album() -> MusicSupplement {
    serde_json::from_value(serde_json::json!({"albumId":42,"title":"Digital album","artists":["Artist"],"description":"Album introduction","company":"Digital label","publishedAt":1,
        "tracks":[{"id":99,"title":"Song","artists":["Artist"],"disc":"1","number":1,"durationMs":180000}]})).unwrap()
}
fn query() -> LibraryQuery {
    LibraryQuery {
        category_id: "music".into(),
        status: None,
        query: String::new(),
    }
}

#[test]
fn manual_music_import_is_atomic_idempotent_and_survives_backup_restore() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let input = request();
    let id = service.create_music(input.clone(), album()).unwrap();
    assert_eq!(service.create_music(input.clone(), album()).unwrap(), id);
    let mut changed = album();
    changed.album_id = 43;
    assert_eq!(
        service.create_music(input, changed).unwrap_err().code,
        "conflict"
    );
    let snapshot = service.list(query()).unwrap();
    assert_eq!(snapshot.copies.len(), 1);
    let item = &snapshot.copies[0];
    assert!(item.source.is_none()); // No invented Discogs source.
    assert_eq!(item.edition.catalog_number, "LOCAL-1");
    assert_eq!(item.copy.amount_minor, Some(2000));
    assert_eq!(
        service
            .supplement(&item.edition_id)
            .unwrap()
            .unwrap()
            .tracks[0]
            .id,
        99
    );
    let backup = service.backup().unwrap();
    let preview = service.prepare_restore(backup).unwrap();
    service.restore(preview.token).unwrap();
    drop(service);
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert_eq!(
        service
            .supplement(&item.edition_id)
            .unwrap()
            .unwrap()
            .description,
        "Album introduction"
    );
}

#[test]
fn supplement_write_failure_rolls_back_the_entire_manual_import() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let raw = Connection::open(dir.join("library.sqlite3")).unwrap();
    raw.execute_batch("CREATE TRIGGER reject_music BEFORE INSERT ON edition_supplements BEGIN SELECT RAISE(ABORT,'test failure'); END;").unwrap();
    assert!(service.create_music(request(), album()).is_err());
    assert!(service.list(query()).unwrap().copies.is_empty());
    for table in ["works", "editions", "media", "copies", "write_receipts"] {
        assert_eq!(
            raw.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}

#[test]
fn manual_import_rejects_invalid_supplement_and_existing_edition() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut invalid = album();
    invalid.album_id = 0;
    assert!(service.create_music(request(), invalid).is_err());
    let input = request();
    service.create(input).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    let mut input = request();
    input.edition = None;
    input.existing_edition_id = Some(item.edition_id);
    assert!(service.create_music(input, album()).is_err());
    assert_eq!(service.list(query()).unwrap().copies.len(), 1);
}

#[test]
fn music_content_is_saved_with_the_copy_and_invalid_disc_rolls_back() {
    let mut service = LibraryService::new(SqliteLibrary::open(&directory()).unwrap());
    let input = request();
    let mut content: EditionContent = serde_json::from_value(serde_json::json!({
        "genres": [], "styles": [], "tracks": [{"title":"Intro","position":"1","duration":"","type_":"track","disc_number":2}]
    })).unwrap();
    assert!(service
        .create_music_with_content(input.clone(), None, Some(content.clone()))
        .is_err());
    assert!(service.list(query()).unwrap().copies.is_empty());
    content.tracks[0].disc_number = Some(1);
    let id = service
        .create_music_with_content(input.clone(), None, Some(content.clone()))
        .unwrap();
    assert_eq!(
        service
            .create_music_with_content(input.clone(), None, Some(content.clone()))
            .unwrap(),
        id
    );
    let edition = &service.list(query()).unwrap().copies[0].edition_id;
    assert_eq!(
        service.edition_content(edition).unwrap().unwrap().tracks[0].title,
        "Intro"
    );
    content.notes = "changed".into();
    assert_eq!(
        service
            .create_music_with_content(input, None, Some(content))
            .unwrap_err()
            .code,
        "conflict"
    );
}

#[test]
fn game_and_physical_edition_are_one_searchable_transaction() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut input = request();
    let edition = input.edition.as_mut().unwrap();
    edition.category_id = "game".into();
    edition.media[0].carrier_id = "cartridge".into();
    let mut content = EditionContent {
        game: Some(GameMetadata {
            platform: "Nintendo Switch".into(),
            localized_title: "夏日口袋".into(),
            characters: "乙\n甲".into(),
            character_cards: vec![
                CharacterCard { id: 1025, translated: Some("乙译".into()), voices: Some(vec!["乙声".into()]), role: Some("secondary".into()), image: Some("data:image/webp;base64,UklGRkgAAABXRUJQVlA4WAoAAAAQAAAAAgAABAAAQUxQSAkAAAABBxAREYiI/gcAVlA4IBgAAAAwAQCdASoDAAUAAUAmJaQAA3AA/v02aAA=".into()) },
                CharacterCard { id: 1024, translated: None, voices: None, role: None, image: None },
            ],
            ..Default::default()
        }),
        ..Default::default()
    };
    let id = service.create_game(input.clone(), content.clone()).unwrap();
    assert_eq!(service.create_game(input, content.clone()).unwrap(), id);
    let backup = service.backup().unwrap();
    let preview = service.prepare_restore(backup).unwrap();
    service.restore(preview.token).unwrap();
    drop(service);
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert!(service.list(query()).unwrap().copies.is_empty());
    let games = service
        .list(LibraryQuery {
            category_id: "game".into(),
            query: "夏日口袋".into(),
            status: None,
        })
        .unwrap();
    assert_eq!(games.copies.len(), 1);
    let saved = service
        .edition_content(&games.copies[0].edition_id)
        .unwrap()
        .unwrap();
    let game = saved.game.unwrap();
    assert_eq!(game.platform, "Nintendo Switch");
    assert_eq!(game.characters, "乙\n甲");
    assert_eq!(game.character_cards[0].id, 1025);
    assert_eq!(game.character_cards[0].translated.as_deref(), Some("乙译"));
    assert_eq!(game.character_cards[0].voices.as_ref().unwrap()[0], "乙声");
    assert_eq!(game.character_cards[0].role.as_deref(), Some("secondary"));
    assert_eq!(
        game.character_cards[0].image,
        content.game.as_ref().unwrap().character_cards[0].image
    );
    let mut malformed = content.clone();
    malformed.game.as_mut().unwrap().character_cards[0].id = 1024;
    assert!(validate_content(&malformed).is_err());
    malformed.game.as_mut().unwrap().character_cards[0].id = 1025;
    malformed.game.as_mut().unwrap().character_cards[0].image = Some("file:///private".into());
    assert!(validate_content(&malformed).is_err());
    content
        .game
        .as_mut()
        .unwrap()
        .screenshots
        .push("file:///private".into());
    assert!(validate_content(&content).is_err());
}
