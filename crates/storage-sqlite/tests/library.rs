use discatelier_application::LibraryService;
use discatelier_contracts::{CreateCopy, LibraryQuery, UpdateCopy};
use discatelier_domain::{CopyDraft, EditionDraft, MediumDraft};
use discatelier_storage::SqliteLibrary;
use uuid::Uuid;

fn request() -> CreateCopy {
    CreateCopy {
        model: None,
        model_token: None,
        physical: None,
        cover: None,
        request_id: Uuid::new_v4().to_string(),
        existing_edition_id: None,
        edition: Some(EditionDraft {
            tags: Vec::new(),
            category_id: "music".into(),
            title: "测试发行".into(),
            creator: "作者".into(),
            edition_label: "初回".into(),
            barcode: "0001234567890".into(),
            catalog_number: "AbC-0001".into(),
            media: vec![
                MediumDraft {
                    carrier_id: "cd".into(),
                    label: "音乐".into(),
                },
                MediumDraft {
                    carrier_id: "bd".into(),
                    label: "现场".into(),
                },
            ],
        }),
        copy: CopyDraft {
            sale: None,
            status: "owned".into(),
            acquired_at: "2026-10-20".into(),
            amount_minor: Some(9990),
            currency: "CNY".into(),
            seller: "店铺".into(),
            purchase_url: "https://example.com/item".into(),
            storage_location: "书架".into(),
            notes: "".into(),
        },
    }
}
fn query() -> LibraryQuery {
    LibraryQuery {
        category_id: "music".into(),
        status: None,
        query: "".into(),
    }
}
// Keep test directories as reviewable evidence; no recursive cleanup.
fn database() -> std::path::PathBuf {
    tempfile::Builder::new()
        .prefix("discatelier-test-")
        .tempdir()
        .unwrap()
        .keep()
}

#[test]
fn yen_rates_survive_restart_and_backup_and_the_first_quote_wins() {
    use discatelier_contracts::YenPurchaseRate;
    let dir = database();
    let original = YenPurchaseRate {
        purchase_date: "2024-05-18".into(),
        quote_date: "2024-05-17".into(),
        cny_per_jpy: "0.046384".into(),
        hkd_per_jpy: "0.050071".into(),
    };
    let backup = {
        let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
        assert_eq!(service.freeze_yen_rate(&original).unwrap(), original);
        service.backup().unwrap()
    };
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let changed = YenPurchaseRate {
        cny_per_jpy: "0.123".into(),
        ..original.clone()
    };
    assert_eq!(service.freeze_yen_rate(&changed).unwrap(), original);
    let prepared = service.prepare_restore(backup).unwrap();
    service.restore(prepared.token).unwrap();
    assert_eq!(service.yen_rate("2024-05-18").unwrap(), Some(original));
    assert!(service.yen_rate("2024-05-19").unwrap().is_none());
}

#[test]
fn restart_preserves_version_media_identifiers_and_purchase() {
    let directory = database();
    let id;
    {
        let mut service = LibraryService::new(SqliteLibrary::open(&directory).unwrap());
        id = service.create(request()).unwrap();
    }
    let service = LibraryService::new(SqliteLibrary::open(&directory).unwrap());
    let snapshot = service.list(query()).unwrap();
    assert_eq!(snapshot.copies.len(), 1);
    assert_eq!(snapshot.copies[0].id, id);
    assert_eq!(snapshot.copies[0].edition.barcode, "0001234567890");
    assert_eq!(snapshot.copies[0].edition.catalog_number, "AbC-0001");
    assert_eq!(snapshot.medium_count, 2);
    assert_eq!(snapshot.amounts["CNY"], "9990");
    assert_eq!(snapshot.copies[0].copy.acquired_at, "2026-10-20");
}
#[test]
fn duplicate_retries_are_idempotent_and_payload_reuse_is_rejected() {
    let mut service = LibraryService::new(SqliteLibrary::open(&database()).unwrap());
    let mut input = request();
    let id = service.create(input.clone()).unwrap();
    assert_eq!(service.create(input.clone()).unwrap(), id);
    input.copy.seller = "另一店铺".into();
    assert_eq!(service.create(input).unwrap_err().code, "conflict");
    assert_eq!(service.list(query()).unwrap().copies.len(), 1);
}
#[test]
fn copies_are_independent_and_stale_edits_cannot_overwrite() {
    let mut service = LibraryService::new(SqliteLibrary::open(&database()).unwrap());
    let first = service.create(request()).unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    let mut duplicate = request();
    duplicate.edition = None;
    duplicate.existing_edition_id = Some(item.edition_id.clone());
    duplicate.copy.currency = "HKD".into();
    duplicate.copy.amount_minor = Some(0);
    service.create(duplicate).unwrap();
    let mut changed = item.copy;
    changed.seller = "新店铺".into();
    let edit = UpdateCopy {
        request_id: Uuid::new_v4().to_string(),
        id: first.clone(),
        expected_revision: 1,
        copy: changed,
    };
    service.update(edit.clone()).unwrap();
    service.update(edit.clone()).unwrap();
    let stale = UpdateCopy {
        request_id: Uuid::new_v4().to_string(),
        ..edit
    };
    assert_eq!(service.update(stale).unwrap_err().code, "conflict");
    let snapshot = service.list(query()).unwrap();
    assert_eq!(snapshot.copies.len(), 2);
    assert!(snapshot
        .copies
        .iter()
        .all(|copy| copy.edition_id == item.edition_id));
    assert_eq!(
        snapshot
            .copies
            .iter()
            .find(|copy| copy.id != first)
            .unwrap()
            .copy
            .seller,
        "店铺"
    );
    assert_eq!(snapshot.amounts["HKD"], "0");
}
#[test]
fn status_price_and_exact_search_rules() {
    let mut service = LibraryService::new(SqliteLibrary::open(&database()).unwrap());
    for (status, price) in [
        ("owned", None),
        ("owned", Some(0)),
        ("wanted", Some(1000)),
        ("transit", Some(2000)),
    ] {
        let mut value = request();
        value.copy.status = status.into();
        value.copy.amount_minor = price;
        service.create(value).unwrap();
    }
    let snapshot = service.list(query()).unwrap();
    assert_eq!(snapshot.owned_count, 2);
    assert_eq!(snapshot.unpriced_count, 1);
    assert_eq!(snapshot.amounts["CNY"], "0");
    assert_eq!(
        service
            .list(LibraryQuery {
                query: "AbC-0001".into(),
                ..query()
            })
            .unwrap()
            .copies
            .len(),
        4
    );
    assert_eq!(
        service
            .list(LibraryQuery {
                query: "abc-0001".into(),
                ..query()
            })
            .unwrap()
            .copies
            .len(),
        4
    );
    assert_eq!(
        service
            .list(LibraryQuery {
                query: "%' OR 1=1 --".into(),
                ..query()
            })
            .unwrap()
            .copies
            .len(),
        0
    );
    assert_eq!(
        service
            .list(LibraryQuery {
                status: Some("wanted".into()),
                ..query()
            })
            .unwrap()
            .copies
            .len(),
        1
    );
}
#[test]
fn invalid_data_is_rejected_before_any_write() {
    let mut service = LibraryService::new(SqliteLibrary::open(&database()).unwrap());
    let mut bad = request();
    bad.copy.acquired_at = "2026-02-30".into();
    assert_eq!(service.create(bad).unwrap_err().code, "validation");
    let mut bad = request();
    bad.copy.purchase_url = "javascript:alert(1)".into();
    assert_eq!(service.create(bad).unwrap_err().code, "validation");
    let mut bad = request();
    bad.copy.amount_minor = Some(-1);
    assert_eq!(service.create(bad).unwrap_err().code, "validation");
    assert_eq!(service.list(query()).unwrap().copies.len(), 0);
}
#[test]
fn missing_edition_rolls_back_and_backup_is_consistent() {
    let directory = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&directory).unwrap());
    let mut bad = request();
    bad.edition = None;
    bad.existing_edition_id = Some(Uuid::new_v4().to_string());
    assert_eq!(service.create(bad).unwrap_err().code, "not_found");
    service.create(request()).unwrap();
    let path = service.backup().unwrap();
    let backup = rusqlite::Connection::open(path).unwrap();
    let integrity: String = backup
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    let count: i64 = backup
        .query_row("SELECT count(*) FROM copies", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
}
#[test]
fn future_and_modified_schemas_are_refused() {
    let directory = database();
    drop(SqliteLibrary::open(&directory).unwrap());
    let connection = rusqlite::Connection::open(directory.join("library.sqlite3")).unwrap();
    connection.pragma_update(None, "user_version", 99).unwrap();
    assert!(SqliteLibrary::open(&directory).is_err());
    connection.pragma_update(None, "user_version", 1).unwrap();
    connection
        .execute("UPDATE schema_migrations SET checksum='modified'", [])
        .unwrap();
    assert!(SqliteLibrary::open(&directory).is_err());
}
#[test]
fn manual_order_survives_reopen_and_backup_without_editing_collection_fields() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    for _ in 0..3 {
        service.create(request()).unwrap();
    }
    let before = service.list(query()).unwrap().copies;
    let ids: Vec<String> = before.iter().map(|x| x.id.clone()).collect();
    service.move_copy(&ids[2], Some(&ids[0])).unwrap();
    let expected = vec![ids[2].clone(), ids[0].clone(), ids[1].clone()];
    assert_eq!(
        service
            .list(query())
            .unwrap()
            .copies
            .iter()
            .map(|x| x.id.clone())
            .collect::<Vec<_>>(),
        expected
    );
    let backup = service.backup().unwrap();
    service.move_copy(&ids[2], None).unwrap();
    drop(service);
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let restore = service.prepare_restore(backup).unwrap();
    service.restore(restore.token).unwrap();
    let after = service.list(query()).unwrap().copies;
    assert_eq!(
        after.iter().map(|x| x.id.clone()).collect::<Vec<_>>(),
        expected
    );
    for item in after {
        assert_eq!(
            serde_json::to_value(&item).unwrap(),
            serde_json::to_value(before.iter().find(|old| old.id == item.id).unwrap()).unwrap()
        );
    }
    assert!(service
        .move_copy(&ids[0], Some(&Uuid::new_v4().to_string()))
        .is_err());
    assert_eq!(
        service
            .list(query())
            .unwrap()
            .copies
            .iter()
            .map(|x| x.id.clone())
            .collect::<Vec<_>>(),
        expected
    );
}

#[test]
fn ordering_does_not_cross_categories_or_drop_unfiltered_items() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    for _ in 0..3 {
        service.create(request()).unwrap();
    }
    let before = service.list(query()).unwrap().copies;
    let mut video = request();
    video.edition.as_mut().unwrap().category_id = "video".into();
    let video_id = service.create(video).unwrap();
    assert!(service.move_copy(&before[0].id, Some(&video_id)).is_err());
    service
        .move_copy(&before[2].id, Some(&before[0].id))
        .unwrap();
    let after = service.list(query()).unwrap().copies;
    assert_eq!(after.len(), 3);
    assert_eq!(after[0].id, before[2].id);
    assert_eq!(after[2].id, before[1].id);
}

#[test]
fn tags_survive_backup_and_filter_before_totals() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let mut tagged = request();
    let edition = tagged.edition.as_mut().unwrap();
    edition.tags = vec!["原声".into(), "绝版".into()];
    edition.creator = "AC/DC / 嘉宾".into();
    service.create(tagged).unwrap();
    service.create(request()).unwrap();
    let backup = service.backup().unwrap();
    let prepared = service.prepare_restore(backup).unwrap();
    service.restore(prepared.token).unwrap();
    let result = service.list_shelf(query(), &["绝版".into(), "现场".into()], "AC/DC").unwrap();
    assert_eq!(result.copies.len(), 1);
    assert_eq!(result.medium_count, 2);
    assert_eq!(result.amounts["CNY"], "9990");
    assert!(result.artist_options.contains(&"嘉宾".to_owned()));
    assert_eq!(result.copies[0].edition.tags, ["原声", "绝版"]);
    assert!(service.list_shelf(query(), &["原声".into()], "作者").unwrap().copies.is_empty());
    assert!(service.list_shelf(LibraryQuery { status: Some("wanted".into()), ..query() }, &["原声".into()], "").unwrap().copies.is_empty());
}

#[test]
fn schema_20_gains_empty_tags_without_reimporting_old_media() {
    let dir = database();
    let mut old = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    old.create(request()).unwrap();
    drop(old);
    let db = rusqlite::Connection::open(dir.join("library.sqlite3")).unwrap();
    db.execute_batch("ALTER TABLE local_media DROP COLUMN lyrics_path; DROP TABLE IF EXISTS edition_discs; DROP TABLE tag_presets; DROP TABLE edition_tags; DELETE FROM schema_migrations WHERE version>=21; PRAGMA user_version=20;").unwrap();
    drop(db);
    std::fs::write(dir.join("local-files.json"), b"obsolete sidecar").unwrap();
    let service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert!(service.list(query()).unwrap().copies[0].edition.tags.is_empty());
}

#[test]
fn editing_shared_tags_updates_all_copies_and_can_clear_the_last_tag() {
    use discatelier_contracts::{CoverChange, ModelChange, UpdateEdition};
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.create(request()).unwrap();
    let first = service.list(query()).unwrap().copies.remove(0);
    service.create(CreateCopy {
        existing_edition_id: Some(first.edition_id.clone()),
        edition: None,
        ..request()
    }).unwrap();
    for tags in [vec!["现场".to_owned()], Vec::new()] {
        let item = service.list(query()).unwrap().copies.remove(0);
        service.update_edition(UpdateEdition {
            disc_faces: None,
            purchases: Vec::new(),
            request_id: Uuid::new_v4().to_string(),
            edition_id: item.edition_id,
            expected_revision: item.edition_revision,
            edition: EditionDraft { tags: tags.clone(), ..item.edition },
            cover: CoverChange::Keep,
            model: ModelChange::Keep,
        }).unwrap();
        let result = service.list(query()).unwrap();
        assert_eq!(result.tag_options, tags);
        assert_eq!(result.copies.len(), 2);
        assert!(result.copies.iter().all(|copy| copy.edition.tags == tags));
    }
}

#[test]
fn available_tags_span_categories_and_exclude_deleted_editions() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    assert!(service.available_tags().unwrap().is_empty());
    for (category, extra) in [("music", "CD"), ("video", "BD")] {
        let mut draft = request();
        let edition = draft.edition.as_mut().unwrap();
        edition.category_id = category.into();
        edition.tags = vec!["初回".into(), extra.into()];
        service.create(draft).unwrap();
    }
    assert_eq!(service.available_tags().unwrap(), ["BD", "CD", "初回"]);
    let music = service.list(query()).unwrap().copies.remove(0);
    service.delete(discatelier_contracts::DeleteCopy {
        request_id: Uuid::new_v4().to_string(), id: music.id, expected_revision: music.revision,
    }).unwrap();
    assert_eq!(service.available_tags().unwrap(), ["BD", "初回"]);
    let deleted = service.recently_deleted().unwrap().remove(0);
    service.restore_deleted(&deleted.deletion_id).unwrap();
    assert_eq!(service.available_tags().unwrap(), ["BD", "CD", "初回"]);
}

#[test]
fn manages_tags_across_editions_and_preserves_unused_presets_in_backups() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    service.manage_tag(None, Some("预设")).unwrap();
    for category in ["music", "video"] {
        let mut draft = request();
        let edition = draft.edition.as_mut().unwrap();
        edition.category_id = category.into();
        edition.tags = vec!["旧名".into(), "另一个".into()];
        service.create(draft).unwrap();
    }
    let before = service.list(query()).unwrap().copies[0].edition_revision;
    assert!(service.manage_tag(Some("旧名"), Some("预设")).is_err());
    assert!(service.manage_tag(None, Some(" ")).is_err());
    service.manage_tag(Some("旧名"), Some("新名")).unwrap();
    for category in ["music", "video"] {
        let item = service.list(LibraryQuery {category_id:category.into(), ..query()}).unwrap().copies.remove(0);
        assert_eq!(item.edition.tags, ["新名", "另一个"]);
    }
    assert_eq!(service.list(query()).unwrap().copies[0].edition_revision, before + 1);
    service.manage_tag(Some("新名"), None).unwrap();
    assert_eq!(service.available_tags().unwrap(), ["另一个","预设"]);
    let backup = service.backup().unwrap();
    service.manage_tag(Some("预设"), None).unwrap();
    let restore = service.prepare_restore(backup).unwrap();
    service.restore(restore.token).unwrap();
    assert_eq!(service.available_tags().unwrap(), ["另一个","预设"]);
}

#[test]
fn sale_is_copy_scoped_reversible_and_survives_restore() {
    let dir = database();
    let mut service = LibraryService::new(SqliteLibrary::open(&dir).unwrap());
    let id = service.create(request()).unwrap();
    service.save_optical_binding("disc", &id, "DISC").unwrap();
    let item = service.list(query()).unwrap().copies.remove(0);
    let mut sold = item.copy.clone();
    sold.status = "sold".into();
    sold.sale = Some(discatelier_domain::Sale {
        sold_at: "2026-11-20".into(), amount_minor: Some(0), currency: "JPY".into(),
        platform: "赠送".into(), notes: "留档".into(),
    });
    let edit = |revision, copy| UpdateCopy {
        id: id.clone(), expected_revision: revision, request_id: Uuid::new_v4().to_string(), copy,
    };
    let filter = |status: &str| LibraryQuery { status: Some(status.into()), ..query() };
    let mut invalid = sold.clone();
    invalid.sale.as_mut().unwrap().sold_at = "2026-09-01".into();
    assert_eq!(service.update(edit(1, invalid)).unwrap_err().code, "validation");
    service.update(edit(1, sold.clone())).unwrap();
    assert!(service.optical_binding("disc").unwrap().is_none());
    assert!(service.list(filter("current")).unwrap().copies.is_empty());
    assert!(service.list(filter("owned")).unwrap().copies.is_empty());
    assert!(service.list(query()).unwrap().amounts.is_empty());
    assert_eq!(service.update(edit(1, item.copy.clone())).unwrap_err().code, "conflict");
    let mut another = request();
    another.edition = None;
    another.existing_edition_id = Some(item.edition_id);
    let other = service.create(another).unwrap();
    let all = service.list(query()).unwrap();
    assert_eq!((all.owned_count, all.copies.len()), (1, 2));
    assert_eq!(all.amounts["CNY"], "9990");
    assert_eq!(service.list(filter("current")).unwrap().copies[0].id, other);
    sold.sale.as_mut().unwrap().amount_minor = None;
    service.update(edit(2, sold)).unwrap();
    let backup = service.backup().unwrap();
    service.update(edit(3, item.copy.clone())).unwrap();
    assert_eq!(service.optical_binding("disc").unwrap().unwrap().copy_id, id);
    let prepared = service.prepare_restore(backup).unwrap();
    service.restore(prepared.token).unwrap();
    let snapshot = service.list(LibraryQuery { query: "留档".into(), ..filter("sold") }).unwrap();
    assert_eq!(snapshot.copies.len(), 1);
    let restored = &snapshot.copies[0];
    assert_eq!(restored.id, id);
    assert_eq!(restored.copy.sale.as_ref().unwrap().amount_minor, None);
    assert_eq!(restored.copy.amount_minor, Some(9990));
    assert_eq!(restored.copy.storage_location, item.copy.storage_location);
    assert!(service.optical_binding("disc").unwrap().is_none());
    service.update(edit(restored.revision, item.copy)).unwrap();
    assert_eq!(service.list(filter("owned")).unwrap().copies.len(), 2);
}
