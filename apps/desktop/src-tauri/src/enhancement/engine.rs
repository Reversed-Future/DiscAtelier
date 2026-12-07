use super::{error, interpolation, model_source, Options};
use crate::{
    data_location::DataLocation, logging::write, playback::PlaybackState,
    playback_backend::PlaybackSession, playback_settings,
};
use discatelier_contracts::AppError;
use std::path::Path;
use tauri::State;

pub(crate) fn external(path: &Path) -> bool {
    if path.as_os_str().is_empty() {
        return false;
    }
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent()?.join("vlc/libvlc.dll").canonicalize().ok());
    !bundled.is_some_and(|p| path.canonicalize().is_ok_and(|actual| p == actual))
}

#[tauri::command]
pub async fn enhancement_switch_vlc(
    app: tauri::AppHandle,
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    session_id: String,
    preferences: Options,
) -> Result<(), AppError> {
    preferences.validate()?;
    let directory = directory.0.clone();
    let player = player.inner().clone();
    let path = crate::bundled_runtime::vlc_library(&app)
        .ok_or_else(|| error("找不到内置 VLC，请重新安装完整版本。"))?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path
            .parent()
            .and_then(Path::parent)
            .is_some_and(interpolation::runtime_verified)
        {
            return Err(error("内置 VLC 或插帧组件校验失败，请重新安装完整版本。"));
        }
        let mut current = player.lock().map_err(|_| error("播放服务不可用。"))?;
        let Some(PlaybackSession::Vlc(session)) = current.as_mut() else {
            return Err(error("播放内容已切换。"));
        };
        if session.snapshot()?.session_id != session_id
            || !session.local_engine().is_some_and(external)
        {
            return Err(error("播放内容或播放器已切换。"));
        }
        let mut settings = playback_settings::read(&directory)?;
        write(
            "info",
            "playback",
            "正在从外置 VLC 切换到内置 VLC，保留本地视频进度",
            None,
        );
        interpolation::configure(&model_source::active(&directory), preferences.word());
        session.switch_local_engine(&session_id, &path)?;
        let snapshot = session.snapshot()?;
        if let (Some(active), Ok(eq)) = (current.as_ref(), crate::equalizer::read(&directory)) {
            let _ = crate::equalizer::apply(active, &snapshot, &eq);
        }
        write(
            "info",
            "playback",
            "内置 VLC 已续播",
            Some(&format!(
                "phase={:?} position={:.2}s",
                snapshot.phase, snapshot.position_seconds
            )),
        );
        settings.vlc_library.clear();
        playback_settings::save(&directory, &settings).map_err(|_| {
            error("已切换并续播，但未能保存默认播放器。请在播放器路径中清空 VLC 路径。")
        })
    })
    .await
    .map_err(|_| error("播放器切换中断。"))?
}
