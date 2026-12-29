use crate::commands::{run, LibraryState};
use discatelier_application::OpticalDeviceProvider;
use discatelier_contracts::{AppError, DiscPlaybackBinding, OpticalBinding, OpticalDrive};
use serde::Serialize;

#[tauri::command]
pub async fn disc_playback_bookmarks(
    library: tauri::State<'_, LibraryState>,
    copy_id: String,
) -> Result<Vec<DiscPlaybackBinding>, AppError> {
    run(library.inner().clone(), move |library| {
        library.disc_bookmarks(&copy_id)
    })
    .await
}

#[derive(Serialize)]
pub struct InsertedDisc {
    drive: OpticalDrive,
    binding: Option<OpticalBinding>,
}

#[tauri::command]
pub async fn disc_playback_drives(
    library: tauri::State<'_, LibraryState>,
) -> Result<Vec<InsertedDisc>, AppError> {
    let drives = tauri::async_runtime::spawn_blocking(|| {
        discatelier_optical_windows::WindowsOptical.enumerate()
    })
    .await
    .map_err(|_| AppError::new("device", "无法读取光驱。"))??;
    run(library.inner().clone(), move |library| {
        let mut inserted = Vec::new();
        for drive in drives {
            if let Some(medium) = &drive.medium {
                let binding = library.optical_binding(&medium.token)?;
                inserted.push(InsertedDisc { drive, binding });
            }
        }
        Ok(inserted)
    })
    .await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdMatchGuard {
    revision: i64,
    linked: bool,
}

#[tauri::command]
pub async fn disc_playback_assign(
    library: tauri::State<'_, LibraryState>,
    copy_id: String,
    disc_key: String,
    mount_point: String,
    token: String,
    playlist: String,
    cd_match: Option<CdMatchGuard>,
) -> Result<(), AppError> {
    let source = tauri::async_runtime::spawn_blocking(move || {
        crate::optical::verify_disc(&mount_point, &token, &playlist)
    })
    .await
    .map_err(|_| AppError::new("device", "无法核对光盘。"))??;
    run(library.inner().clone(), move |library| {
        if let Some(guard) = cd_match {
            let binding = library.optical_binding(&source.media_token)?;
            let unchanged = match binding {
                Some(link) => guard.linked && link.copy_id == copy_id && link.disc_key.is_none(),
                None => !guard.linked,
            };
            let music = library.list(discatelier_contracts::LibraryQuery {
                category_id: "music".into(),
                ..Default::default()
            })?;
            let valid = music.copies.iter().any(|copy| {
                copy.id == copy_id
                    && copy.edition_revision == guard.revision
                    && copy.copy.sale.is_none()
                    && (guard.linked || copy.copy.status == "owned")
                    && discatelier_application::physical_discs::number(
                        &disc_key,
                        &copy.edition.media,
                    )
                    .and_then(|n| copy.edition.media.get(n - 1))
                    .is_some_and(|medium| medium.carrier_id == "cd")
            });
            if !unchanged || !valid || discatelier_contracts::cd_track(&source.playlist).is_none() {
                return Err(AppError::new(
                    "conflict",
                    "光盘关联或收藏已更改，请重新选择。",
                ));
            }
        }
        library.assign_playback_disc(&source.media_token, &copy_id, &disc_key, &source.label)
    })
    .await
}
