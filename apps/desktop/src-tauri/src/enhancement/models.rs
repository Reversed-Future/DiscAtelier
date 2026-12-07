use super::{error, AppError, DataLocation, PlaybackState, State};
use discatelier_player_vlc::interpolation;
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, AtomicU64, Ordering},
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use tokio::sync::Mutex;

use super::model_source::{self, MODEL};
const PARTS: [(&str, u64); 2] = [("flownet.param", 16532), ("flownet.bin", 10614320)];
const TOTAL: u64 = PARTS[0].1 + PARTS[1].1;

#[derive(Default)]
pub struct Transfer {
    pub(super) guard: Mutex<()>,
    cancelled: AtomicBool,
    pub(super) stopped_test: std::sync::Arc<AtomicU64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    received: u64,
    total: u64,
    bytes_per_second: u64,
    remaining_seconds: Option<u64>,
}

fn io(_: std::io::Error) -> AppError {
    error("无法读写 RIFE 模型目录。")
}
fn check_unused(
    player: &PlaybackState,
    root: &Path,
    operation: impl FnOnce() -> Result<(), AppError>,
) -> Result<(), AppError> {
    let current = player.lock().map_err(|_| error("无法读取当前播放状态。"))?;
    if let Some(session) = current.as_ref() {
        let s = session.snapshot()?;
        if s.phase.active()
            && s.source.media_token == "local-video"
            && model_source::active(root).join(MODEL).join("flownet.bin").exists()
        {
            return Err(error("请先停止本地视频，再更换或卸载插帧模型。"));
        }
    }
    operation()
}

fn stage(root: &Path) -> PathBuf {
    root.join("rife-transfer")
}
fn install(root: &Path, player: &PlaybackState) -> Result<(), AppError> {
    let incoming = stage(root);
    if !interpolation::models_verified(&incoming) {
        return Err(error("RIFE v4.6 文件校验失败，请重新下载或导入。"));
    }
    let target = root.join(MODEL);
    fs::create_dir_all(&target).map_err(io)?;
    check_unused(player, root, || {
        for (name, _) in PARTS {
            fs::rename(incoming.join(MODEL).join(name), target.join(name)).map_err(io)?;
        }
        model_source::select(root, false).map_err(io)
    })
}

#[tauri::command]
pub async fn enhancement_import(
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    transfer: State<'_, Transfer>,
    folder: Option<String>,
) -> Result<(), AppError> {
    let _guard = transfer
        .guard
        .try_lock()
        .map_err(|_| error("模型正在处理中。"))?;
    let root = directory.0.clone();
    let player = player.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = folder else {
            if !model_source::bundled().is_some_and(|path| interpolation::models_verified(&path)) {
                return Err(error("内置模型校验失败，请重新安装或导入模型。"));
            }
            return check_unused(&player, &root, || model_source::select(&root, true).map_err(io));
        };
        let incoming = stage(&root).join(MODEL);
        fs::create_dir_all(&incoming).map_err(io)?;
        for (name, size) in PARTS {
            let source = Path::new(&folder).join(name);
            if source
                .metadata()
                .map_err(|_| error("请选择包含 flownet.param 和 flownet.bin 的模型目录。"))?
                .len()
                != size
            {
                return Err(error("文件大小与 RIFE v4.6 不符。"));
            }
            let target = incoming.join(name);
            if target.exists()
                && source.canonicalize().map_err(io)? == target.canonicalize().map_err(io)?
            {
                return Err(error("请选择下载缓存以外的模型目录。"));
            }
            let mut tmp = tempfile::NamedTempFile::new_in(&incoming).map_err(io)?;
            std::io::copy(&mut fs::File::open(source).map_err(io)?, tmp.as_file_mut())
                .map_err(io)?;
            tmp.persist(target)
                .map_err(|_| error("无法保存导入文件。"))?;
        }
        install(&root, &player)
    })
    .await
    .map_err(|_| error("模型导入中断。"))?
}

#[tauri::command]
pub fn enhancement_uninstall(
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    transfer: State<'_, Transfer>,
) -> Result<(), AppError> {
    let _guard = transfer
        .guard
        .try_lock()
        .map_err(|_| error("模型正在处理中。"))?;
    // Never modify installed application resources.
    check_unused(&player, &directory.0, || {
        if model_source::active(&directory.0) != directory.0 {
            return model_source::select(&directory.0, false).map_err(io);
        }
        fs::remove_file(directory.0.join(MODEL).join("flownet.bin")).map_err(io)
    })
}

#[tauri::command]
pub fn enhancement_cancel(transfer: State<'_, Transfer>) {
    transfer.cancelled.store(true, Ordering::Release);
}

async fn fetch(root: &Path, received: &AtomicU64) -> Result<(), AppError> {
    let incoming = stage(root).join(MODEL);
    fs::create_dir_all(&incoming).map_err(io)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(35))
        .build()
        .map_err(|_| error("无法建立模型下载连接。"))?;
    let mut completed = 0;
    for (name, size) in PARTS {
        let target = incoming.join(name);
        let mut length = target.metadata().map(|m| m.len()).unwrap_or(0);
        if length > size || (length == size && !interpolation::part_verified(&stage(root), name)) {
            fs::File::create(&target).map_err(io)?;
            length = 0;
        }
        received.store(completed + length, Ordering::Relaxed);
        if length < size {
            let url=format!("https://raw.githubusercontent.com/nihui/rife-ncnn-vulkan/master/models/rife-v4.6/{name}");
            let mut request = client.get(url).header("Accept-Encoding", "identity");
            if length > 0 {
                request = request.header("Range", format!("bytes={length}-"));
            }
            let mut response = request
                .send()
                .await
                .map_err(|_| error("无法连接 GitHub，请重试或导入本地模型。"))?;
            if response.status() == reqwest::StatusCode::OK {
                length = 0;
            } else if response.status() != reqwest::StatusCode::PARTIAL_CONTENT
                || response
                    .headers()
                    .get("content-range")
                    .and_then(|v| v.to_str().ok())
                    != Some(format!("bytes {length}-{}/{size}", size - 1).as_str())
            {
                return Err(error("下载源未返回请求的模型文件范围。"));
            }
            let mut file = fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(length == 0)
                .append(length > 0)
                .open(&target)
                .map_err(io)?;
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|_| error("下载中断，可继续下载。"))?
            {
                length += chunk.len() as u64;
                if length > size {
                    return Err(error("模型大小校验失败。"));
                }
                file.write_all(&chunk).map_err(io)?;
                received.store(completed + length, Ordering::Relaxed);
            }
            if length != size {
                return Err(error("下载尚未完成，可继续下载。"));
            }
        }
        completed += size;
    }
    Ok(())
}

#[tauri::command]
pub async fn enhancement_download(
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    transfer: State<'_, Transfer>,
    progress: Channel<Progress>,
) -> Result<(), AppError> {
    let _guard = transfer
        .guard
        .try_lock()
        .map_err(|_| error("模型正在处理中。"))?;
    transfer.cancelled.store(false, Ordering::Release);
    let received = AtomicU64::new(0);
    let download = fetch(&directory.0, &received);
    tokio::pin!(download);
    let mut timer = tokio::time::interval(Duration::from_millis(250));
    let mut previous = (Instant::now(), 0);
    loop {
        tokio::select! {
            biased;
            _=timer.tick()=>{
                if transfer.cancelled.load(Ordering::Acquire){return Err(error("已取消，可继续下载。"));}
                let bytes=received.load(Ordering::Relaxed);
                let elapsed=previous.0.elapsed().as_secs_f64();
                let rate=(bytes.saturating_sub(previous.1) as f64/elapsed.max(0.25)) as u64;
                if elapsed>=1.0 {previous=(Instant::now(),bytes);}
                let _=progress.send(Progress{received:bytes,total:TOTAL,bytes_per_second:rate,
                    remaining_seconds:(rate>0).then(||(TOTAL-bytes).div_ceil(rate))});
            }
            result=&mut download=>{result?;break;}
        }
    }
    if transfer.cancelled.load(Ordering::Acquire) {
        return Err(error("已取消，可继续下载。"));
    }
    install(&directory.0, &player)
}
