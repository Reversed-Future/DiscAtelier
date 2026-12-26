mod cache;
mod channel;
mod components;
mod credentials;
mod github;
#[cfg(test)]
mod signature_tests;

use crate::{commands::LibraryState, optical::OpticalState, playback::PlaybackState};
use channel::UpdateChannel;
use discatelier_contracts::AppError;
use github::error;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Mutex,
};
use tauri::{ipc::Channel, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct UpdateState {
    busy: AtomicBool,
    generation: AtomicU64,
    channel: Mutex<UpdateChannel>,
    initialized: tokio::sync::OnceCell<()>,
    pending: Mutex<Option<Pending>>,
}
#[derive(Clone)]
struct Pending {
    channel: UpdateChannel,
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
        channel: UpdateChannel,
    ) -> Result<Self, AppError> {
        let full_size = github::validate_manifest(&release, &manifest, channel)?;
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
            channel,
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
            let channel = UpdateChannel::load(
                cache_path(&app).parent().unwrap(),
                &app.package_info().version,
            );
            if let Ok(mut selected) = state.channel.lock() {
                *selected = channel;
            }
            let restored = tauri::async_runtime::spawn_blocking(move || {
                let path = cache_path(&app);
                let (receipt, file, size) = cache::header(&path)?;
                if receipt.channel != channel
                    || !channel.newer(&receipt.release, &app.package_info().version)
                {
                    drop(file);
                    let _ = std::fs::remove_file(path);
                    return None;
                }
                let mut pending =
                    Pending::parse(&app, receipt.release, receipt.manifest, channel).ok()?;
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
    fn selected(&self) -> Result<UpdateChannel, AppError> {
        self.channel
            .lock()
            .map(|c| *c)
            .map_err(|_| error("更新服务不可用。"))
    }
    fn begin(&self) -> Result<Operation<'_>, AppError> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| error("更新操作正在进行。"))?;
        self.generation.fetch_add(1, Ordering::AcqRel);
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
    channel: UpdateChannel,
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
    let channel = state
        .channel
        .lock()
        .map_err(|_| error("更新服务不可用。"))?;
    let pending = state
        .pending
        .lock()
        .map_err(|_| error("更新服务不可用。"))?;
    Ok(UpdateStatus {
        channel: *channel,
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
pub async fn update_set_channel(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
    channel: UpdateChannel,
) -> Result<UpdateStatus, AppError> {
    initialize(&app, &state).await;
    let _operation = state.begin()?;
    {
        let mut selected = state
            .channel
            .lock()
            .map_err(|_| error("更新服务不可用。"))?;
        if *selected != channel {
            let mut pending = state
                .pending
                .lock()
                .map_err(|_| error("更新服务不可用。"))?;
            let path = cache_path(&app);
            channel.save(path.parent().unwrap())?;
            *selected = channel;
            *pending = None;
            // The receipt also records its channel, even if the cache file is locked.
            let _ = std::fs::remove_file(path);
        }
    }
    update_status(app, state.clone()).await
}

#[tauri::command]
pub async fn update_check(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
) -> Result<UpdateStatus, AppError> {
    initialize(&app, &state).await;
    // Network requests may outlive a channel switch. Downloads and installation
    // remain exclusive and invalidate any in-flight discovery.
    let (generation, channel, ready) = {
        let _operation = state.begin()?;
        let channel = state.selected()?;
        let ready = state
            .pending
            .lock()
            .map_err(|_| error("更新服务不可用。"))?
            .as_ref()
            .is_some_and(|p| p.ready.is_some());
        (state.generation.load(Ordering::Acquire), channel, ready)
    };
    if ready {
        return update_status(app, state.clone()).await;
    }
    let token = credentials::read()?;
    let client = github::client()?;
    let release = github::latest(&client, token.as_deref(), channel).await?;
    let next = if channel.newer(&release, &app.package_info().version) {
        let asset = github::asset(&release, "latest.json", 256 * 1024)?;
        let manifest = serde_json::from_slice(
            &github::read(&client, &asset.url, token.as_deref(), asset.size, |_, _| {}).await?,
        )
        .map_err(|_| error("更新清单无效。"))?;
        Some(Pending::parse(&app, release, manifest, channel)?)
    } else {
        None
    };
    {
        let mut pending = state
            .pending
            .lock()
            .map_err(|_| error("更新服务不可用。"))?;
        if generation == state.generation.load(Ordering::Acquire) {
            *pending = next;
        }
    }
    update_status(app, state.clone()).await
}
#[tauri::command]
pub async fn update_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdateState>,
    on_progress: Channel<Progress>,
) -> Result<UpdateStatus, AppError> {
    initialize(&app, &state).await;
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
        channel: pending.channel,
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
    if pending.channel != state.selected()?
        || !pending
            .channel
            .newer(&pending.release, &app.package_info().version)
    {
        return Err(error("更新通道或版本已变化，请重新检查。"));
    }
    let path = cache_path(&app);
    let verified = tauri::async_runtime::spawn_blocking(move || {
        if compact && !pending.compatible() {
            return Err(error("本地组件已更改，请重新下载更新。"));
        }
        let (update, expected) = pending.package(compact)?;
        let (receipt, file, size) =
            cache::header(&path).ok_or_else(|| error("未找到更新文件，请重新下载。"))?;
        if receipt.channel != pending.channel
            || receipt.release.tag_name != pending.release.tag_name
            || receipt.compact != compact
            || size != expected
        {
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
