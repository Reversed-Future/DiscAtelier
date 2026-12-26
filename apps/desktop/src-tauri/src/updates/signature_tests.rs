use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::{Updater, UpdaterExt};

fn updater() -> Updater {
    // MockRuntime has no native window/event loop and never touches user data.
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let mut context = mock_context(noop_assets());
    context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    app.updater_builder()
        .target("windows-x86_64")
        .build()
        .unwrap()
}
fn manifest(version: &str) -> serde_json::Value {
    serde_json::json!({
        "version": version,
        "platforms": { "windows-x86_64": {
            "url": "https://api.github.com/repos/Reversed-Future/DiscAtelier/releases/assets/123",
            "signature": include_str!("fixtures/payload.signature").trim()
        } }
    })
}
#[test]
fn signed_payload_passes_but_corruption_and_wrong_version_fail() {
    let updater = updater();
    let update = updater.restore_update(manifest("0.1.4")).unwrap().unwrap();
    assert!(update
        .verify(include_bytes!("fixtures/payload.txt"))
        .is_ok());
    assert!(update.verify(b"changed payload").is_err());
    let beta = updater
        .restore_update(manifest("0.1.4-beta.1"))
        .unwrap()
        .unwrap();
    assert!(beta.verify(include_bytes!("fixtures/payload.txt")).is_err());
    let mislabeled = updater.restore_update(manifest("0.1.5")).unwrap().unwrap();
    assert!(mislabeled
        .verify(include_bytes!("fixtures/payload.txt"))
        .is_err());
}
#[test]
fn equal_or_older_versions_do_not_produce_an_installable_update() {
    let updater = updater(); // mock app version is 0.1.0
    assert!(updater.restore_update(manifest("0.1.0")).unwrap().is_none());
    assert!(updater.restore_update(manifest("0.0.9")).unwrap().is_none());
}
#[test]
fn cached_download_roundtrips_and_damaged_payload_fails_verification() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("updates").join("pending.bin");
    let payload = include_bytes!("fixtures/payload.txt");
    let metadata = manifest("0.1.4");
    let release = serde_json::from_value(serde_json::json!({
        "tag_name":"v0.1.4", "draft":false, "prerelease":false,
        "assets":[{"name":"DiscAtelier_0.1.4_x64-setup.exe", "state":"uploaded",
        "url":metadata["platforms"]["windows-x86_64"]["url"],"size":payload.len()}]
    }))
    .unwrap();
    let receipt = super::cache::Receipt {
        channel: super::UpdateChannel::Stable,
        release,
        manifest: metadata,
        compact: false,
    };
    for (bytes, valid) in [(payload.as_slice(), true), (b"bad".as_slice(), false)] {
        super::cache::save(&path, &receipt, bytes).unwrap();
        let (restored, file, size) = super::cache::header(&path).unwrap();
        let expected = super::github::validate_manifest(
            &restored.release,
            &restored.manifest,
            restored.channel,
        )
        .unwrap();
        let update = updater()
            .restore_update(restored.manifest)
            .unwrap()
            .unwrap();
        let bytes = super::cache::bytes(file, size).unwrap();
        assert_eq!(update.verify(&bytes).is_ok(), valid);
        assert_eq!(expected == size, valid);
    }
    std::fs::write(&path, u32::MAX.to_le_bytes()).unwrap();
    assert!(super::cache::header(&path).is_none());
}

#[test]
fn unsigned_payload_cannot_be_verified() {
    let mut unsigned = manifest("0.1.4");
    unsigned["platforms"]["windows-x86_64"]["signature"] = "".into();
    let update = updater().restore_update(unsigned).unwrap().unwrap();
    assert!(update
        .verify(include_bytes!("fixtures/payload.txt"))
        .is_err());
}

#[test]
#[ignore = "Explicit release verification: public GitHub read, no installation or user-data access"]
fn verify_published_release() {
    let token = std::env::var("GITHUB_TOKEN")
        .ok()
        .or_else(|| std::env::var("GH_TOKEN").ok());
    let token = token.as_deref();
    tauri::async_runtime::block_on(async {
        let client = super::github::client().unwrap();
        let channel = if env!("CARGO_PKG_VERSION_PRE").is_empty() {
            super::UpdateChannel::Stable
        } else {
            super::UpdateChannel::Beta
        };
        let release = super::github::latest(&client, token, channel)
            .await
            .unwrap();
        assert_eq!(release.tag_name, format!("v{}", env!("CARGO_PKG_VERSION")));
        let asset = super::github::asset(&release, "latest.json", 256 * 1024).unwrap();
        let manifest = serde_json::from_slice(
            &super::github::read(&client, &asset.url, token, asset.size, |_, _| {})
                .await
                .unwrap(),
        )
        .unwrap();
        let expected_size = super::github::validate_manifest(&release, &manifest, channel).unwrap();
        let update = updater().restore_update(manifest).unwrap().unwrap();
        let bytes = super::github::read(
            &client,
            update.download_url.as_str(),
            token,
            expected_size,
            |_, _| {},
        )
        .await
        .unwrap();
        assert_eq!(bytes.len() as u64, expected_size);
        update.verify(&bytes).unwrap();
        let mut damaged = bytes.clone();
        damaged[0] ^= 1;
        assert!(update.verify(&damaged).is_err());
        println!("Verified public release {}: {} bytes; damaged package rejected; installer not executed", release.tag_name, bytes.len());
    });
}

#[test]
#[ignore = "Explicit local release verification: reads installer bytes, never executes them"]
fn verify_local_release_package() {
    let path = std::env::var("DISCATELIER_VERIFY_PACKAGE").expect("Set the exact installer path");
    let version = std::env::var("DISCATELIER_VERIFY_VERSION")
        .unwrap_or_else(|_| env!("CARGO_PKG_VERSION").to_owned());
    let bytes = std::fs::read(&path).unwrap();
    let mut update = updater()
        .restore_update(manifest(&version))
        .unwrap()
        .unwrap();
    update.signature = std::fs::read_to_string(format!("{path}.sig"))
        .unwrap()
        .trim()
        .to_owned();
    update.verify(&bytes).unwrap();
    println!(
        "Local package signature and signed version verified: {} bytes",
        bytes.len()
    );
}
