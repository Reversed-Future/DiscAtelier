mod cache;
mod components;
mod credentials;
mod github;
#[cfg(test)]
mod signature_tests;

use crate::{commands::LibraryState, optical::OpticalState, playback::PlaybackState};
use discatelier_contracts::AppError;
use github::error;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{ipc::Channel, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct UpdateState {
    busy: AtomicBool,
    initialized: tokio::sync::OnceCell<()>,
    pending: Mutex<Option<Pending>>,
}
#[derive(Clone)]
struct Pending {
    full: Update,
    full_size: u64,
    release: github::Release,
    compact: Option<(components::Compact, Update, u64)>,
    ready: Option<bool>,
}
impl Pending {
    fn parse(
        app: &tauri::AppHandle,
        release: github::Release,
        manifest: serde_json::Value,
    ) -> Result<Self, AppError> {
        let full_size = github::validate_manifest(&release, &manifest)?;
        let updater = app
            .updater_builder()
            .build()
            .map_err(|_| error("更新配置无效。"))?;
        let full = updater
            .restore_update(manifest.clone())
            .map_err(|_| error("无法读取签名更新信息。"))?
            .ok_or_else(|| error("没有可安装的新版本。"))?;
        let compact = serde_json::from_value::<components::Compact>(manifest["compact"].clone())
            .ok()
            .and_then(|info| {
                let size = info.valid(&release, &full.version)?;
                if size >= full_size {
                    return None;
                }
                let mut small = manifest;
                small["platforms"]["windows-x86_64"] =
                    serde_json::json!({"url": info.url, "signature": info.signature});
                Some((info, updater.restore_update(small).ok()??, size))
            });
        Ok(Self {
            full,
            full_size,
            release,
            compact,
            ready: None,
        })
    }
    fn package(&self, compact: bool) -> Result<(&Update, u64), AppError> {
        if !compact {
            return Ok((&self.full, self.full_size));
        }
        self.compact
            .as_ref()
            .map(|(_, u, size)| (u, *size))
            .ok_or_else(|| error("精简更新信息无效。"))
    }
    fn compatible(&self) -> bool {
        self.compact
            .as_ref()
            .is_some_and(|(info, _, _)| info.installed())
    }
}
fn cache_path(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.state::<crate::data_location::DataLocation>()
        .0
        .join("updates")
        .join("pending.bin")
}
async fn initialize(app: &tauri::AppHandle, state: &UpdateState) {
    state
        .initialized
        .get_or_init(|| async {
            let app = app.clone();
            let restored = tauri::async_runtime::spawn_blocking(move || {
                let path = cache_path(&app);
                let (receipt, file, size) = cache::header(&path)?;
                if github::version(&receipt.release).ok()? <= app.package_info().version {
                    drop(file);
                    let _ = std::fs::remove_file(path);
                    return None;
                }
                let mut pending = Pending::parse(&app, receipt.release, receipt.manifest).ok()?;
                let (update, expected) = pending.package(receipt.compact).ok()?;
                if size == expected
                    && (!receipt.compact || pending.compatible())
                    && update.verify(&cache::bytes(file, size).ok()?).is_ok()
                {
                    pending.ready = Some(receipt.compact);
                }
                Some(pending)
            })
            .await;
            if let Ok(Some(pending)) = restored {
                if let Ok(mut slot) = state.pending.lock() {
                    *slot = Some(pending);
                }
            }
        })
        .await;
}
struct Operation<'a>(&'a AtomicBool);
impl UpdateState {
    fn begin(&self) -> Result<Operation<'_>, AppError> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| error("更新操作正在进行。"))?;
        Ok(Operation(&self.busy))
    }
}
impl Drop for Operation<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    current_version: String,
    configured: bool,
    available: Option<Available>,
}
#[derive(Serialize)]
pub struct Available {
    version: String,
    notes: String,
    ready: bool,
}
#[derive(Clone, Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

#[tauri::command]
pub async fn update_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
) -> Result<UpdateStatus, AppError> {
    initialize(&app, &state).await;
    let pending = state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?;
    Ok(UpdateStatus {
        current_version: app.package_info().version.to_string(),
        configured: true,
        available: pending.as_ref().map(|p| Available {
            version: p.full.version.clone(),
            notes: p.full.body.clone().unwrap_or_default(),
            ready: p.ready.is_some(),
        }),
    })
}
#[tauri::command]
pub fn update_save_token(
    state: tauri::State<'_, UpdateState>,
    token: String,
) -> Result<(), AppError> {
    let _operation = state.begin()?;
    credentials::save(&token)?;
    *state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))? = None;
    Ok(())
}
#[tauri::command]
pub fn update_forget_token(state: tauri::State<'_, UpdateState>) -> Result<(), AppError> {
    let _operation = state.begin()?;
    credentials::forget()?;
    *state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))? = None;
    Ok(())
}
#[tauri::command]
pub async fn update_check(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
) -> Result<UpdateStatus, AppError> {
    initialize(&app, &state).await;
    let _operation = state.begin()?;
    if state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?
        .as_ref()
        .is_some_and(|p| p.ready.is_some())
    {
        return update_status(app, state.clone()).await;
    }
    let token = credentials::read()?;
    let client = github::client()?;
    let release: github::Release = serde_json::from_slice(
        &github::read(
            &client,
            github::LATEST,
            token.as_deref(),
            2 * 1024 * 1024,
            |_, _| {},
        )
        .await?,
    )
    .map_err(|_| error("GitHub 发行信息无效。"))?;
    if github::version(&release)? > app.package_info().version {
        let asset = github::asset(&release, "latest.json", 256 * 1024)?;
        let manifest = serde_json::from_slice(
            &github::read(&client, &asset.url, token.as_deref(), asset.size, |_, _| {}).await?,
        )
        .map_err(|_| error("更新清单无效。"))?;
        let pending = Pending::parse(&app, release, manifest)?;
        *state
            .pending
            .lock()
            .map_err(|_| error("更新服务不可用。"))? = Some(pending);
    } else {
        *state
            .pending
            .lock()
            .map_err(|_| error("更新服务不可用。"))? = None;
    }
    update_status(app, state.clone()).await
}
#[tauri::command]
pub async fn update_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
    on_progress: Channel<Progress>,
) -> Result<UpdateStatus, AppError> {
    let _operation = state.begin()?;
    let pending = state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?
        .clone()
        .ok_or_else(|| error("请先检查更新。"))?;
    let (pending, compact) = tauri::async_runtime::spawn_blocking(move || {
        let compact = pending.compatible();
        (pending, compact)
    })
    .await
    .map_err(|_| error("无法检查本地组件。"))?;
    let (update, size) = pending.package(compact)?;
    let token = credentials::read()?;
    let mut last = std::time::Instant::now();
    let bytes = github::read(
        &github::client()?,
        update.download_url.as_str(),
        token.as_deref(),
        size,
        |received, _| {
            if last.elapsed().as_millis() >= 100 || received == size {
                let _ = on_progress.send(Progress {
                    received,
                    total: Some(size),
                });
                last = std::time::Instant::now();
            }
        },
    )
    .await?;
    if bytes.len() as u64 != size {
        return Err(error("下载文件不完整，请重试。"));
    }
    update
        .verify(&bytes)
        .map_err(|_| error("更新签名校验失败，已拒绝安装。"))?;
    let path = cache_path(&app);
    let receipt = cache::Receipt {
        manifest: pending.full.raw_json,
        release: pending.release,
        compact,
    };
    tauri::async_runtime::spawn_blocking(move || cache::save(&path, &receipt, &bytes))
        .await
        .map_err(|_| error("无法保存下载的更新。"))??;
    state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?
        .as_mut()
        .ok_or_else(|| error("请重新检查更新。"))?
        .ready = Some(compact);
    update_status(app, state.clone()).await
}
#[tauri::command]
pub async fn update_install(
    app: tauri::AppHandle,
    directory: tauri::State<'_, crate::data_location::DataLocation>,
    state: tauri::State<'_, UpdateState>,
    optical: tauri::State<'_, OpticalState>,
    library: tauri::State<'_, LibraryState>,
    playback: tauri::State<'_, PlaybackState>,
) -> Result<(), AppError> {
    let _operation = state.begin()?;
    if app
        .state::<crate::playback_exit::PlaybackExit>()
        .is_closing()
    {
        return Err(error("应用正在关闭。"));
    }
    let pending = state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?
        .clone()
        .ok_or_else(|| error("请先下载更新。"))?;
    let compact = pending.ready.ok_or_else(|| error("请先下载更新。"))?;
    let path = cache_path(&app);
    let verified = tauri::async_runtime::spawn_blocking(move || {
        if compact && !pending.compatible() {
            return Err(error("本地组件已更改，请重新下载更新。"));
        }
        let (update, expected) = pending.package(compact)?;
        let (_, file, size) =
            cache::header(&path).ok_or_else(|| error("未找到更新文件，请重新下载。"))?;
        if size != expected {
            return Err(error("更新文件不完整，请重新下载。"));
        }
        let bytes = cache::bytes(file, size)?;
        update
            .verify(&bytes)
            .map_err(|_| error("更新签名校验失败，请重新下载。"))?;
        Ok((update.clone(), bytes))
    })
    .await
    .map_err(|_| error("无法读取下载的更新。"))?;
    let (update, bytes) = verified.inspect_err(|_| {
        if let Ok(mut slot) = state.pending.lock() {
            if let Some(p) = slot.as_mut() {
                p.ready = None;
            }
        }
    })?;
    let library = library.inner().clone();
    let playback = playback.inner().clone();
    let directory = directory.0.clone();
    // The shared optical gate prevents playback starting between the check and
    // installation. Hold the library lock through backup and installer launch.
    let result = crate::optical::run(optical.inner().clone(), move |_| {
        // Stop playback first so its final history checkpoint is written before
        // the library lock and update backup.
        crate::playback::shutdown(&playback);
        if crate::playback::active(&playback)? {
            return Err(error("无法停止当前播放，请稍后重试。"));
        }
        // Retain the write gate even when LibraryService failed to open a newer
        // schema. Backup uses SQLite's read-only snapshot API independently.
        let _library = library.lock().map_err(|_| error("收藏库不可访问。"))?;
        discatelier_storage::backup_for_update(&directory)?;
        update
            .install(bytes.as_slice())
            .map_err(|_| error("安装程序未能启动，请重新下载后重试。"))
    })
    .await;
    // Windows exits only after a successfully launched, verified installer.
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operations_are_exclusive_and_errors_release_the_gate() {
        let state = UpdateState::default();
        let first = state.begin().unwrap();
        assert!(state.begin().is_err());
        drop(first);
        assert!(state.begin().is_ok());
    }
}
