use crate::{commands::LibraryState, data_location::DataLocation};
use discatelier_application::{LibraryService, PlaybackHistoryRepository};
use discatelier_contracts::AppError;
use discatelier_storage::SqliteLibrary;
use std::path::Path;

pub(super) fn open(directory: &Path) -> Result<LibraryService<SqliteLibrary>, AppError> {
    let result = SqliteLibrary::open(directory).and_then(|mut repository| {
        repository.interrupt_playback()?;
        Ok(LibraryService::new(repository))
    });
    if let Err(error) = &result {
        crate::logging::write("error", "library", "收藏库打开失败", Some(&error.message));
    }
    result
}

#[tauri::command]
pub async fn library_retry_open(
    state: tauri::State<'_, LibraryState>,
    location: tauri::State<'_, DataLocation>,
) -> Result<(), AppError> {
    let state = state.inner().clone();
    let directory = location.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut service = state.lock().map_err(|_| AppError::new("storage", "收藏服务不可用，请重启应用。"))?;
        if service.is_err() {
            *service = open(&directory);
            service.as_ref().map_err(Clone::clone)?;
            crate::recently_deleted::start_cleanup(state.clone());
        }
        Ok(())
    }).await.map_err(|_| AppError::new("storage", "未能重新打开收藏库。"))?
}
