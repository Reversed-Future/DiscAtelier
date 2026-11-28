use crate::commands::{run, LibraryState};
use discatelier_application::MediaRepository;
use discatelier_contracts::{AppError, RelocationReport};
use discatelier_storage::media_relocation;
use std::path::PathBuf;

#[tauri::command]
pub async fn library_export_portable(
    state: tauri::State<'_, LibraryState>,
    path: PathBuf,
) -> Result<(), AppError> {
    run(state.inner().clone(), move |s| {
        s.media_store().export_portable(&path)
    })
    .await
}

#[tauri::command]
pub async fn library_attach_legacy_media(
    state: tauri::State<'_, LibraryState>,
    token: String,
    path: PathBuf,
) -> Result<i64, AppError> {
    run(state.inner().clone(), move |s| {
        s.media_store().attach_legacy_media(&token, &path)
    })
    .await
}

#[tauri::command]
pub async fn media_relocate(
    state: tauri::State<'_, LibraryState>,
    folder: Option<PathBuf>,
) -> Result<RelocationReport, AppError> {
    let rows = run(state.inner().clone(), |s| s.media_store().media_rows()).await?;
    // Scanning a large media disk must not occupy the collection service lock.
    let (before, after, report) = tauri::async_runtime::spawn_blocking(move || {
        let (after, report) = media_relocation::plan(&rows, folder.as_deref())?;
        Ok::<_, AppError>((rows, after, report))
    })
    .await
    .map_err(|_| AppError::new("local-files", "媒体扫描未能完成。"))??;
    run(state.inner().clone(), move |s| {
        s.media_store().relocate_bindings(&before, &after)
    })
    .await?;
    Ok(report)
}

#[tauri::command]
pub async fn media_relocate_one(
    state: tauri::State<'_, LibraryState>,
    old: String,
    path: PathBuf,
) -> Result<(), AppError> {
    run(state.inner().clone(), move |s| {
        let repo = s.media_store();
        let before = repo.media_rows()?;
        let after = media_relocation::manual(&before, &old, &path)?;
        repo.relocate_bindings(&before, &after)
    })
    .await
}
