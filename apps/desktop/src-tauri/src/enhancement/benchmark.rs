use super::measurement::{parse, Measurement};
use super::{error, interpolation, models::Transfer, AppError, DataLocation, PlaybackState, State};
use std::{
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

#[tauri::command]
pub fn enhancement_stop_benchmark(transfer: State<'_, Transfer>, run_id: u64) {
    transfer.stopped_test.store(run_id, Ordering::Release);
}

#[tauri::command]
pub async fn enhancement_benchmark(
    run_id: u64,
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    transfer: State<'_, Transfer>,
) -> Result<Option<Vec<Measurement>>, AppError> {
    let _guard = transfer
        .guard
        .try_lock()
        .map_err(|_| error("模型正在处理中。"))?;
    let stopped = transfer.stopped_test.clone();
    let player = player.inner().clone();
    let directory = super::model_source::active(&directory.0);
    tauri::async_runtime::spawn_blocking(move || {
        let fail = || error("性能测试未完成，请检查显卡驱动和插帧组件。");
        if crate::playback::active(&player)? {
            return Err(error("请先停止播放，再运行性能测试。"));
        }
        let path = std::env::current_exe().map_err(|_| fail())?;
        let root = path.parent().ok_or_else(fail)?;
        if !interpolation::runtime_verified(root) || !interpolation::models_verified(&directory) {
            return Err(error("请先安装并校验插帧组件与模型。"));
        }
        let cancelled = || stopped.load(Ordering::Acquire) == run_id;
        if cancelled() {
            return Ok(None);
        }
        let mut child = Command::new(root.join("atelier-rife.exe"))
            .current_dir(directory)
            .arg("--benchmark")
            .creation_flags(0x08000000)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| fail())?;
        let start = Instant::now();
        while child.try_wait().map_err(|_| fail())?.is_none() {
            if cancelled() {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(None);
            }
            if start.elapsed() > Duration::from_secs(300)
                || crate::playback::active(&player).unwrap_or(true)
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error("开始播放或测试超时，已停止性能测试。"));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let output = child.wait_with_output().map_err(|_| fail())?;
        if cancelled() {
            return Ok(None);
        }
        if !output.status.success() {
            return Err(fail());
        }
        parse(&String::from_utf8_lossy(&output.stdout))
            .map(Some)
            .ok_or_else(fail)
    })
    .await
    .map_err(|_| error("性能测试中断。"))?
}
