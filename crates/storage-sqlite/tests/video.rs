use discatelier_application::LibraryService;
use discatelier_contracts::*;
use discatelier_storage::SqliteLibrary;
use rusqlite::Connection;
use serde_json::{json, to_value};
fn directory() -> std::path::PathBuf {
    tempfile::Builder::new()
        .prefix("discatelier-video-")
        .tempdir()
        .unwrap()
        .keep()
}
fn query() -> LibraryQuery {
    LibraryQuery {
        category_id: "video".into(),
        query: String::new(),
        status: None,
    }
}
fn request() -> CreateCopy {
    serde_json::from_value(json!({"requestId":uuid::Uuid::new_v4().to_string(),"edition":{"categoryId":"video","title":"实体 第1卷","creator":"","editionLabel":"初回版","barcode":"123","catalogNumber":"BD-001","media":[{"carrierId":"bd","label":"第1–2集"}]},"existingEditionId":null,"copy":{"status":"owned","acquiredAt":"2020-01-01","amountMinor":12000,"currency":"JPY","seller":"保留商店","purchaseUrl":"","storageLocation":"书架","notes":"保留备注"}})).unwrap()
}
fn metadata() -> VideoMetadata {
    serde_json::from_value(json!({"work":{"source":"bangumi","externalId":311,"title":"作品","originalTitle":"原名","summary":"作品简介","premiereDate":"2010-01-01","posterUrl":"","episodeCount":12,"genres":["动画"],"people":[{"name":"人员","role":"导演"}]},"physical":{"territory":"日本","releaseDate":"2011-02-03","volume":"第1卷","includedContent":"第1–2集","packaging":"附小册子"}})).unwrap()
}
#[test]
fn video_faces_survive_reopen_and_follow_the_remaining_disc() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut draft = request();
    draft.edition.as_mut().unwrap().media = serde_json::from_value(json!([
        {"carrierId":"bd","label":"本编"}, {"carrierId":"dvd","label":"花絮"}
    ])).unwrap();
    service.create_video_with_content(draft, metadata(), None).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    let png = |bytes: &[u8]| format!("data:image/png;base64,{}", STANDARD.encode(bytes));
    let bd = png(include_bytes!("../../../apps/desktop/src-tauri/icons/32x32.png"));
    let dvd = png(include_bytes!("../../../apps/desktop/src-tauri/icons/128x128.png"));
    let mut update = UpdateEdition {
        disc_faces: Some(vec![
            Some(DiscFace::Replace { data_url: bd.clone() }),
            Some(DiscFace::Replace { data_url: dvd.clone() }),
        ]),
        purchases: vec![],
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: item.edition_id,
        expected_revision: item.edition_revision,
        edition: item.edition,
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    service.update_video_with_content(update.clone(), metadata(), None).unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let saved = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(saved.disc_assets.len(), 2);
    for (i, expected) in [bd, dvd].into_iter().enumerate() {
        let face = &saved.disc_assets[i];
        assert_eq!(face.disc_index as usize, i + 1);
        assert_eq!(service.cover(face.asset_id.clone()).unwrap(), expected);
    }
    let id = saved.disc_assets[1].asset_id.clone();
    update.edition.media.remove(0);
    update.disc_faces = Some(vec![Some(DiscFace::Keep { asset_id: id.clone(), disc_index: Some(2) })]);
    update.request_id = uuid::Uuid::new_v4().to_string();
    update.expected_revision = saved.edition_revision;
    service.update_video_with_content(update, metadata(), None).unwrap();
    let moved = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(moved.disc_assets.len(), 1);
    assert_eq!(moved.disc_assets[0].disc_index, 1);
    assert_eq!(moved.disc_assets[0].asset_id, id);
}

#[test]
fn physical_disc_contents_share_the_video_transaction_and_remain_separate_from_the_work() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut draft = request();
    draft.edition.as_mut().unwrap().media = serde_json::from_value(json!([
        {"carrierId":"bd","label":"本编"}, {"carrierId":"bd","label":"特典一"}, {"carrierId":"dvd","label":"特典二"}
    ])).unwrap();
    let content: EditionContent = serde_json::from_value(json!({"genres":[],"styles":[],"tracks":[
        {"title":"访谈","position":"1","disc_number":2}, {"title":"预告","position":"1","disc_number":3}
    ]})).unwrap();
    let id = service
        .create_video_with_content(draft, metadata(), Some(content.clone()))
        .unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    let discs = service.edition_discs(&item.edition_id).unwrap();
    assert_eq!(
        discs.iter().map(|d| d.label.as_str()).collect::<Vec<_>>(),
        ["Disc 1. 本编", "Disc 2. 特典一", "Disc 3. 特典二"]
    );
    service
        .save_optical_disc_binding("test-feature-disc", &id, "本编", Some(&discs[0].key))
        .unwrap();
    let update = UpdateEdition {
        disc_faces: None,
        purchases: Vec::new(),
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: item.edition_id.clone(),
        expected_revision: item.edition_revision,
        edition: item.edition.clone(),
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    let mut invalid = content.clone();
    invalid.tracks[0].disc_number = Some(4);
    assert!(service
        .update_video_with_content(update.clone(), metadata(), Some(invalid))
        .is_err());
    let mut edited = content;
    edited.tracks[0].title = "访谈完整版".into();
    service
        .update_video_with_content(update.clone(), metadata(), Some(edited.clone()))
        .unwrap();
    service
        .update_video_with_content(update.clone(), metadata(), Some(edited))
        .unwrap();
    let mut other = metadata();
    other.physical.volume = "其他".into();
    assert!(service
        .update_video_with_content(update, other, None)
        .is_err());
    drop(service);
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let saved = service.edition_content(&item.edition_id).unwrap().unwrap();
    assert_eq!(saved.tracks[0].title, "访谈完整版");
    assert_eq!(saved.tracks[1].disc_number, Some(3));
    assert_eq!(
        service
            .video_metadata(&item.edition_id)
            .unwrap()
            .unwrap()
            .work
            .unwrap()
            .title,
        "作品"
    );
}

#[test]
fn removing_a_bonus_disc_preserves_the_other_physical_disc_binding() {
    let mut service = LibraryService::new(SqliteLibrary::open(&directory()).unwrap());
    let mut draft = request();
    draft.edition.as_mut().unwrap().media = serde_json::from_value(json!([
        {"carrierId":"bd","label":"本编"}, {"carrierId":"bd","label":"特典一"}, {"carrierId":"dvd","label":"特典二"}
    ])).unwrap();
    let id = service.create_video(draft, metadata()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    service
        .save_optical_disc_binding("bonus-1", &id, "特典一", Some("manual:2"))
        .unwrap();
    service
        .save_optical_disc_binding("bonus-2", &id, "特典二", Some("manual:3"))
        .unwrap();
    let mut edition = item.edition;
    edition.media.remove(1);
    let update = UpdateEdition {
        disc_faces: None,
        purchases: Vec::new(),
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: item.edition_id,
        expected_revision: item.edition_revision,
        edition,
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    service.update_video(update, metadata()).unwrap();
    let removed = service.optical_binding("bonus-1").unwrap().unwrap();
    let shifted = service.optical_binding("bonus-2").unwrap().unwrap();
    assert_eq!(removed.copy_id, id);
    assert!(removed.disc_key.is_none());
    assert_eq!(shifted.disc_key.as_deref(), Some("manual:2"));
    assert_eq!(shifted.disc_label.as_deref(), Some("Disc 2. 特典二"));
}

#[test]
fn video_create_is_atomic_idempotent_and_does_not_replace_physical_fields() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let r = request();
    let encoded = to_value(&r).unwrap();
    let id = service.create_video(r, metadata()).unwrap();
    assert_eq!(
        service
            .create_video(serde_json::from_value(encoded.clone()).unwrap(), metadata())
            .unwrap(),
        id
    );
    let mut changed = metadata();
    changed.physical.volume = "不同卷".into();
    assert!(service
        .create_video(serde_json::from_value(encoded).unwrap(), changed)
        .is_err());
    let item = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(item.edition.title, "实体 第1卷");
    assert_eq!(item.edition.media.len(), 1);
    assert!(item.cover_asset_id.is_none());
    let stored = service.video_metadata(&item.edition_id).unwrap().unwrap();
    assert_eq!(stored.work.unwrap().episode_count, Some(12));
    assert_eq!(stored.physical.included_content, "第1–2集");
    let mut bad = request();
    bad.cover = Some("not an image".into());
    assert!(service.create_video(bad, metadata()).is_err());
    assert_eq!(service.list(query()).unwrap().copies.len(), 1);
}
#[test]
fn attach_existing_edit_conflict_and_restore_preserve_purchase_data() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create(request()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    assert!(service.video_metadata(&item.edition_id).unwrap().is_none());
    let update = UpdateEdition {
        disc_faces: None,
        purchases: Vec::new(),
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: item.edition_id.clone(),
        expected_revision: item.edition_revision,
        edition: item.edition.clone(),
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    let encoded = to_value(&update).unwrap();
    service.update_video(update, metadata()).unwrap();
    assert!(service
        .update_video(
            UpdateEdition {
                request_id: uuid::Uuid::new_v4().to_string(),
                ..serde_json::from_value(encoded).unwrap()
            },
            metadata()
        )
        .is_err());
    let after = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(to_value(item.copy).unwrap(), to_value(after.copy).unwrap());
    let backup = service.backup().unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let preview = service.prepare_restore(backup).unwrap();
    service.restore(preview.token).unwrap();
    assert_eq!(
        to_value(service.video_metadata(&item.edition_id).unwrap().unwrap()).unwrap(),
        to_value(metadata()).unwrap()
    );
}
#[test]
fn schema_ten_gets_backup_and_existing_collection_is_unchanged() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create(request()).unwrap();
    let before = service.list(query()).unwrap().copies.remove(0);
    drop(service);
    let conn = Connection::open(dir.join("library.sqlite3")).unwrap();
    conn.execute_batch("DROP TABLE IF EXISTS edition_discs; DROP TABLE tag_presets; DROP TABLE edition_tags; DROP TABLE local_media; DROP VIEW active_copies; DROP TABLE recently_deleted; DROP TABLE yen_purchase_rates; DROP TABLE video_edition_chapter_links; DROP TABLE optical_bindings; DROP TABLE collection_order; DROP TABLE video_edition_parts; DROP TABLE video_edition_details; DROP TABLE video_work_metadata; DELETE FROM schema_migrations WHERE version>=11; PRAGMA user_version=10;").unwrap();
    drop(conn);
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let after = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(to_value(before).unwrap(), to_value(after).unwrap());
    let backups = service.backups().unwrap();
    assert_eq!(backups.len(), 1);
    let old = Connection::open(&backups[0].path).unwrap();
    assert_eq!(
        old.pragma_query_value::<i64, _>(None, "user_version", |r| r.get(0))
            .unwrap(),
        10
    );
    assert_eq!(
        old.query_row("SELECT count(*) FROM copies", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}
#[test]
fn extended_work_fields_roundtrip_restore_and_legacy_defaults() {
    let legacy = metadata();
    assert!(legacy.work.as_ref().unwrap().facts.is_empty());
    assert!(legacy.work.as_ref().unwrap().chapters.is_none());
    assert!(legacy.work.as_ref().unwrap().characters.is_empty());
    let old_character = json!({"name":"春日野穹","role":"主角","actors":["田口宏子"],"portraitUrl":"https://lain.bgm.tv/pic/crt/l/2c/78/1152_crt_Unim8.jpg"});
    let decoded: VideoCharacter = serde_json::from_value(old_character.clone()).unwrap();
    assert!(decoded.facts.is_empty());
    assert!(decoded.actor_portraits.is_empty());
    assert_eq!(to_value(decoded).unwrap(), old_character);
    let old_chapter = json!({"id":52323,"group":"本篇","number":"1","title":"悠远的记忆","originalTitle":"ハルカナキオク","airDate":"2010-10-04","duration":"00:26:00"});
    let decoded: VideoChapter = serde_json::from_value(old_chapter.clone()).unwrap();
    assert!(decoded.episode_kind.is_none());
    assert!(decoded.season_number.is_none());
    assert_eq!(to_value(decoded).unwrap(), old_chapter);
    let mut extended = legacy.clone();
    let work = extended.work.as_mut().unwrap();
    work.facts = vec![VideoFact {
        label: "别名".into(),
        values: vec![
            VideoFactValue {
                text: "Yosuga no Sora".into(),
                url: String::new(),
            },
            VideoFactValue {
                text: "緣之空".into(),
                url: String::new(),
            },
        ],
    }];
    work.characters = vec![VideoCharacter {
        avatar: String::new(),
        portrait_url: "https://lain.bgm.tv/pic/crt/l/2c/78/1152_crt_Unim8.jpg".into(),
        name: "春日野穹".into(),
        role: "主角".into(),
        actors: vec!["田口宏子".into()],
        facts: vec![VideoFact {
            label: "身高".into(),
            values: vec![VideoFactValue {
                text: "152cm".into(),
                url: String::new(),
            }],
        }],
        actor_portraits: vec![VideoActorPortrait {
            name: "田口宏子".into(),
            portrait_url: "https://lain.bgm.tv/pic/crt/l/8c/3a/5020_prsn_tP7Ll.jpg?r=1636505739"
                .into(),
        }],
    }];
    work.chapters = Some(vec![VideoChapter {
        episode_kind: Some(0),
        season_number: None,
        id: 52323,
        group: "本篇".into(),
        number: "1".into(),
        title: "悠远的记忆".into(),
        original_title: "ハルカナキオク".into(),
        air_date: "2010-10-04".into(),
        duration: "00:26:00".into(),
        summary: String::new(),
        image_url: String::new(),
    }]);
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create_video(request(), extended.clone()).unwrap();
    let before = service.list(query()).unwrap().copies.remove(0);
    let backup = service.backup().unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert_eq!(
        to_value(service.video_metadata(&before.edition_id).unwrap().unwrap()).unwrap(),
        to_value(&extended).unwrap()
    );
    let preview = service.prepare_restore(backup).unwrap();
    service.restore(preview.token).unwrap();
    let after = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(to_value(&before).unwrap(), to_value(after).unwrap());
    assert_eq!(
        to_value(service.video_metadata(&before.edition_id).unwrap().unwrap()).unwrap(),
        to_value(extended).unwrap()
    );
}

#[test]
fn merging_sources_keeps_legacy_work_purchase_and_gallery_through_restore() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let old = metadata();
    service.create_video(request(), old.clone()).unwrap();
    let before = service.list(query()).unwrap().copies.remove(0);
    let conn = Connection::open(dir.join("library.sqlite3")).unwrap();
    let payload: String = conn
        .query_row("SELECT payload FROM video_work_metadata", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&payload).unwrap(),
        to_value(&old.work).unwrap()
    );
    drop(conn);
    let mut merged = old.clone();
    let mut tmdb = old.work.as_ref().unwrap().clone();
    tmdb.source = VideoSource::TmdbTv;
    tmdb.summary = "TMDB 的另一份简介".into();
    tmdb.chapters = Some(vec![VideoChapter {
        episode_kind: None,
        season_number: Some(1),
        id: 63056,
        group: "第一季".into(),
        number: "1".into(),
        title: "第一集".into(),
        original_title: "Episode 1".into(),
        air_date: "2011-04-17".into(),
        duration: "62 分钟".into(),
        summary: "单集简介".into(),
        image_url: "https://image.tmdb.org/t/p/w500/9hGF3WUkBf7cSjMg0cdMDHJkByd.jpg".into(),
    }]);
    tmdb.images = Some(vec![VideoImage {
        kind: VideoImageKind::Poster,
        url: "https://image.tmdb.org/t/p/original/poster.jpg".into(),
        preview_url: "https://image.tmdb.org/t/p/w500/poster.jpg".into(),
        width: 500,
        height: 750,
        language: "ja".into(),
    }]);
    merged.additional_works.push(tmdb);
    let update = UpdateEdition {
        disc_faces: None,
        purchases: Vec::new(),
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: before.edition_id.clone(),
        expected_revision: before.edition_revision,
        edition: before.edition.clone(),
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    let encoded = to_value(&update).unwrap();
    service.update_video(update, merged.clone()).unwrap();
    let stored = service.video_metadata(&before.edition_id).unwrap().unwrap();
    assert_eq!(to_value(&stored).unwrap(), to_value(&merged).unwrap());
    assert_eq!(
        to_value(&stored.work).unwrap(),
        to_value(&old.work).unwrap()
    );
    assert!(service
        .update_video(
            UpdateEdition {
                request_id: uuid::Uuid::new_v4().to_string(),
                ..serde_json::from_value(encoded).unwrap()
            },
            old.clone()
        )
        .is_err());
    let after = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(
        to_value(&before.copy).unwrap(),
        to_value(&after.copy).unwrap()
    );
    assert_eq!(
        to_value(&before.edition).unwrap(),
        to_value(&after.edition).unwrap()
    );
    assert_eq!(before.cover_asset_id, after.cover_asset_id);
    let backup = service.backup().unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let restore = service.prepare_restore(backup).unwrap();
    service.restore(restore.token).unwrap();
    assert_eq!(
        to_value(service.video_metadata(&before.edition_id).unwrap().unwrap()).unwrap(),
        to_value(&merged).unwrap()
    );
}

#[test]
fn source_validation_rejects_duplicates_or_orphans_and_keeps_old_serialization() {
    let old = metadata();
    assert!(!to_value(&old)
        .unwrap()
        .as_object()
        .unwrap()
        .contains_key("additionalWorks"));
    let mut bad = old.clone();
    bad.additional_works.push(old.work.clone().unwrap());
    assert!(validate_video(&bad).is_err());
    bad.work = None;
    assert!(validate_video(&bad).is_err());
    let mut valid = old.clone();
    let mut additional = old.work.unwrap();
    additional.source = VideoSource::TmdbTv;
    valid.additional_works.push(additional);
    assert!(validate_video(&valid).is_ok());
}
#[test]
fn parts_are_explicit_and_preserved_with_purchase_through_restore() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut value = metadata();
    let mut back = value.work.clone().unwrap();
    back.external_id = 312;
    back.title = "后编".into();
    value.additional_works.push(back);
    value.parts = serde_json::from_value(json!([
      {"id":"front","label":"前编","sourceKeys":["bangumi:311"],"coverSourceKey":"bangumi:311"},
      {"id":"back","label":"后编","sourceKeys":["bangumi:312"],"coverSourceKey":"bangumi:312"}
    ]))
    .unwrap();
    service.create_video(request(), value.clone()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(service.list(query()).unwrap().copies.len(), 1);
    let backup = service.backup().unwrap();
    let mut invalid = value.clone();
    invalid.parts[1].source_keys = vec!["bangumi:311".into()];
    let update = UpdateEdition {
        disc_faces: None,
        purchases: Vec::new(),
        request_id: uuid::Uuid::new_v4().to_string(),
        edition_id: item.edition_id.clone(),
        expected_revision: item.edition_revision,
        edition: item.edition.clone(),
        cover: CoverChange::Keep,
        model: ModelChange::Keep,
    };
    assert!(service.update_video(update, invalid).is_err());
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let restore = service.prepare_restore(backup).unwrap();
    service.restore(restore.token).unwrap();
    assert_eq!(
        to_value(service.video_metadata(&item.edition_id).unwrap().unwrap()).unwrap(),
        to_value(value).unwrap()
    );
    assert_eq!(
        to_value(service.list(query()).unwrap().copies[0].copy.clone()).unwrap(),
        to_value(item.copy).unwrap()
    );
}

#[test]
fn schema_eleven_migrates_with_backup_and_no_automatic_parts() {
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create_video(request(), metadata()).unwrap();
    let before = service.list(query()).unwrap().copies.remove(0);
    drop(service);
    let connection = Connection::open(dir.join("library.sqlite3")).unwrap();
    connection.execute_batch("DROP TABLE IF EXISTS edition_discs; DROP TABLE tag_presets; DROP TABLE edition_tags; DROP TABLE local_media; DROP VIEW active_copies; DROP TABLE recently_deleted; DROP TABLE yen_purchase_rates; DROP TABLE video_edition_chapter_links; DROP TABLE optical_bindings; DROP TABLE collection_order; DROP TABLE video_edition_parts; DELETE FROM schema_migrations WHERE version>=12; PRAGMA user_version=11;").unwrap();
    drop(connection);
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert!(service
        .video_metadata(&before.edition_id)
        .unwrap()
        .unwrap()
        .parts
        .is_empty());
    assert_eq!(
        to_value(service.list(query()).unwrap().copies.remove(0)).unwrap(),
        to_value(before).unwrap()
    );
    let backups = service.backups().unwrap();
    assert_eq!(backups.len(), 1);
    let old = Connection::open(&backups[0].path).unwrap();
    assert_eq!(
        old.pragma_query_value::<i64, _>(None, "user_version", |row| row.get(0))
            .unwrap(),
        11
    );
}

#[test]
fn optional_chapter_links_roundtrip_restore_and_validation() {
    let mut value = metadata();
    assert!(!to_value(&value)
        .unwrap()
        .as_object()
        .unwrap()
        .contains_key("chapterLinks"));
    value.chapter_links = vec![
        serde_json::from_value(json!({"bangumi":"52323","tmdb":"63056"})).unwrap(),
        serde_json::from_value(json!({"bangumi":"52324","tmdb":"63057"})).unwrap(),
    ];
    let mut duplicate = value.clone();
    duplicate
        .chapter_links
        .push(serde_json::from_value(json!({"bangumi":"52323","tmdb":"63058"})).unwrap());
    assert!(validate_video(&duplicate).is_err());
    let mut non_canonical = value.clone();
    non_canonical.chapter_links[0].bangumi = "052323".into();
    assert!(validate_video(&non_canonical).is_err());
    let mut same_tmdb = value.clone();
    same_tmdb.chapter_links[1].tmdb = "63056".into();
    assert!(validate_video(&same_tmdb).is_err());
    assert!(validate_video(&value).is_ok());

    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create_video(request(), value.clone()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(
        to_value(service.video_metadata(&item.edition_id).unwrap().unwrap()).unwrap(),
        to_value(&value).unwrap()
    );
    let backup = service.backup().unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let restore = service.prepare_restore(backup).unwrap();
    service.restore(restore.token).unwrap();
    assert_eq!(
        to_value(service.video_metadata(&item.edition_id).unwrap().unwrap()).unwrap(),
        to_value(&value).unwrap()
    );
    let connection = Connection::open(dir.join("library.sqlite3")).unwrap();
    assert_eq!(
        connection
            .query_row::<i64, _, _>(
                "SELECT count(*) FROM video_edition_chapter_links",
                [],
                |row| row.get(0)
            )
            .unwrap(),
        1
    );
    assert_eq!(
        connection
            .pragma_query_value::<i64, _>(None, "user_version", |row| row.get(0))
            .unwrap(),
        29
    );
}

#[test]
fn creation_keeps_physical_drafts_with_their_disc_index() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let dir = directory();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut input = request();
    let image = format!("data:image/png;base64,{}", STANDARD.encode(include_bytes!(
        "../../../apps/desktop/src-tauri/icons/32x32.png"
    )));
    input.physical = Some(serde_json::from_value(serde_json::json!({
        "discFaces":[{"action":"replace","dataUrl":image}],
        "accessories":[{"id":uuid::Uuid::new_v4().to_string(),"photos":[{"dataUrl":image}],
            "details":{"condition":"","notes":"","record":{"type":"accessory","kind":"card",
                "name":"","expected":1,"quantity":1,"state":"complete","shared":false}}}]
    })).unwrap());
    service.create_video(input, metadata()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    assert_eq!(item.disc_assets.len(), 1);
    assert_eq!(item.disc_assets[0].disc_index, 1);
    assert!(service.archive(&item.id).unwrap().entries[0].photos[0].asset_id.is_some());
}
