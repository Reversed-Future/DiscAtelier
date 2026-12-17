use crate::commands::{run, LibraryState};
use discatelier_contracts::{AppError, ArchiveChange, CopyArchive};

#[tauri::command]
pub async fn library_archive(
    state: tauri::State<'_, LibraryState>,
    copy_id: String,
) -> Result<CopyArchive, AppError> {
    run(state.inner().clone(), move |service| {
        service.archive(&copy_id)
    })
    .await
}

#[tauri::command]
pub async fn library_archive_save(
    state: tauri::State<'_, LibraryState>,
    change: ArchiveChange,
) -> Result<CopyArchive, AppError> {
    run(state.inner().clone(), move |service| {
        service.save_archive(change)
    })
    .await
}

#[tauri::command]
pub async fn library_archive_names(
    state: tauri::State<'_, LibraryState>,
) -> Result<Vec<String>, AppError> {
    run(state.inner().clone(), |service| service.archive_names()).await
}
