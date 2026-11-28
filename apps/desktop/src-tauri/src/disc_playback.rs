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

#[tauri::command]
pub async fn disc_playback_assign(
    library: tauri::State<'_, LibraryState>,
    copy_id: String,
    disc_key: String,
    mount_point: String,
    token: String,
    playlist: String,
) -> Result<(), AppError> {
    let source = tauri::async_runtime::spawn_blocking(move || {
        crate::optical::verify_disc(&mount_point, &token, &playlist)
    })
    .await
    .map_err(|_| AppError::new("device", "无法核对光盘。"))??;
    run(library.inner().clone(), move |library| {
        library.assign_playback_disc(&source.media_token, &copy_id, &disc_key, &source.label)
    })
    .await
}
