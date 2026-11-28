use crate::commands::{run, LibraryState};
use discatelier_contracts::{AppError, DeletedCollection};
use std::time::Duration;

pub fn start_cleanup(state: LibraryState) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            if let Err(error) = run(state.clone(), |service| service.expire_deleted()).await {
                crate::logging::write(
                    "warn",
                    "library",
                    "最近删除清理未完成",
                    Some(&error.message),
                );
            }
        }
    });
}

#[tauri::command]
pub async fn library_recently_deleted(
    state: tauri::State<'_, LibraryState>,
) -> Result<Vec<DeletedCollection>, AppError> {
    run(state.inner().clone(), |service| service.recently_deleted()).await
}

#[tauri::command]
pub async fn library_restore_deleted(
    state: tauri::State<'_, LibraryState>,
    deletion_id: String,
) -> Result<(), AppError> {
    run(state.inner().clone(), move |service| {
        service.restore_deleted(&deletion_id)
    })
    .await
}

#[tauri::command]
pub async fn library_purge_deleted(
    state: tauri::State<'_, LibraryState>,
    deletion_ids: Vec<String>,
) -> Result<(), AppError> {
    run(state.inner().clone(), move |service| {
        service.purge_deleted(&deletion_ids)
    })
    .await
}
