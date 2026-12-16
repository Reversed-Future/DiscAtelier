//! Resolve playback targets from trusted library bindings. URLs never cross IPC to the webview.
use crate::{
    commands::LibraryState,
    data_location::DataLocation,
    playback::{PlaybackGuard, PlaybackState},
    playback_backend::PlaybackSession,
};
use discatelier_contracts::{
    AppError, PlaybackControl, PlaybackPhase, PlaybackSnapshot, PlaybackSource,
};
use discatelier_player_mpv::{
    music::{Device, Gain, MusicSession, Output, Track},
    Checkpoint,
};
use discatelier_player_vlc::music_output::{self as vlc, MusicOutput};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::Manager;

const FILE: &str = "music-output.json";
fn error(s: &str) -> AppError {
    AppError::new("music-output", s)
}
fn executable(app: &tauri::AppHandle) -> Result<PathBuf, AppError> {
    app.path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join("mpv/mpv.exe"))
        .filter(|p| p.is_file())
        .ok_or_else(|| error("未找到内置 MPV，请使用完整安装包修复。"))
}
fn read(dir: &Path) -> Result<Output, AppError> {
    match fs::read(dir.join(FILE)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Output::default()),
        Ok(bytes) if bytes.len() <= 4096 => {
            let output: Output =
                serde_json::from_slice(&bytes).map_err(|_| error("音乐输出设置格式错误。"))?;
            output.validate()?;
            Ok(output)
        }
        _ => Err(error("无法读取音乐输出设置。")),
    }
}
#[tauri::command]
pub fn music_output_get(directory: tauri::State<'_, DataLocation>) -> Result<Output, AppError> {
    read(&directory.0)
}
#[tauri::command]
pub async fn music_devices(app: tauri::AppHandle) -> Result<Vec<Device>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = crate::playback_settings::read(&app.state::<DataLocation>().0)?;
        let path = crate::playback_settings::vlc_path(&app, &settings)?;
        // Retain the endpoint keys already persisted by the original settings page.
        Ok(vlc::devices(&path)?
            .into_iter()
            .map(|(id, description)| Device {
                name: format!("wasapi/{}", id.braced()),
                description,
            })
            .collect())
    })
    .await
    .map_err(|_| error("读取音频设备失败。"))?
}
#[tauri::command]
pub async fn music_output_save(app: tauri::AppHandle, output: Output) -> Result<(), AppError> {
    output.validate()?;
    if output.device != "auto"
        && !music_devices(app.clone())
            .await?
            .iter()
            .any(|d| d.name == output.device)
    {
        return Err(error("指定设备不在线，请刷新后重新选择。"));
    }
    let dir = app.state::<DataLocation>().0.clone();
    let temp = dir.join(format!("music-output-{}.tmp", uuid::Uuid::new_v4()));
    let data = serde_json::to_vec(&output).map_err(|_| error("无效的输出设置。"))?;
    fs::write(&temp, data)
        .and_then(|_| fs::rename(temp, dir.join(FILE)))
        .map_err(|_| error("音乐输出设置未能保存。"))
}

pub enum Route {
    Vlc(MusicOutput),
    Started(PlaybackSnapshot),
}

fn vlc_output(output: &Output) -> Result<Option<MusicOutput>, AppError> {
    if output.gapless || output.exclusive {
        return Ok(None);
    }
    let device = if output.device == "auto" {
        None
    } else {
        Some(
            output
                .device
                .strip_prefix("wasapi/")
                .and_then(|id| uuid::Uuid::parse_str(id).ok())
                .ok_or_else(|| error("无效的输出设备。"))?,
        )
    };
    let gain = match output.replay_gain {
        Gain::No => vlc::Gain::Off,
        Gain::Track => vlc::Gain::Track,
        Gain::Album => vlc::Gain::Album,
    };
    Ok(Some(MusicOutput { device, gain }))
}

pub fn launch(
    app: &tauri::AppHandle,
    player: &PlaybackState,
    guard: Option<&PlaybackGuard>,
    directory: &Path,
    source: &PlaybackSource,
    location: &str,
    seconds: f64,
    checkpoint: Checkpoint,
) -> Result<Route, AppError> {
    let output = read(directory)?;
    let mut current = player.lock().map_err(|_| error("播放服务不可用。"))?;
    let track = || Track {
        source: source.clone(),
        location: location.to_owned(),
    };
    if let Some(g) = guard.filter(|g| g.switch_audio) {
        let session = match current.as_mut() {
            Some(PlaybackSession::Music(session)) => session,
            Some(PlaybackSession::Vlc(session)) => return Ok(Route::Vlc(session.music_output())),
            _ => return Err(error("当前音乐状态已改变，请重试。")),
        };
        let prior = session.snapshot()?;
        if g.session_id.as_ref() != Some(&prior.session_id)
            || prior.seeking
            || !matches!(prior.phase, PlaybackPhase::Playing | PlaybackPhase::Paused)
            || (prior.source.media_token == "local-audio") == (source.media_token == "local-audio")
        {
            return Err(error("当前音乐状态已改变，请重试。"));
        }
        return session
            .switch(&prior.session_id, track())
            .map(Route::Started);
    }
    if let Some(settings) = vlc_output(&output)? {
        crate::logging::write(
            "info",
            "playback",
            "VLC 音乐输出",
            Some(&format!(
                "replaygain={:?} system_device={}",
                settings.gain,
                settings.device.is_none()
            )),
        );
        return Ok(Route::Vlc(settings));
    }
    if let Some(g) = guard {
        g.verify(current.as_ref())?
    } else if current
        .as_ref()
        .is_some_and(|s| s.snapshot().is_ok_and(|s| s.phase.active()))
    {
        return Err(error("请先停止当前播放。"));
    }
    let exe = executable(app)?;
    let eq = crate::equalizer::read(directory).unwrap_or_default();
    let volume = crate::playback_memory::read(directory).volume;
    let filter = PlaybackControl::Equalizer {
        enabled: eq.enabled,
        preamp: eq.preamp,
        bands: eq.bands,
    };
    crate::logging::write(
        "info",
        "playback",
        "内置 MPV · WASAPI 音乐输出",
        Some(&format!(
            "gapless={} replaygain={:?} exclusive={} system_device={}",
            output.gapless,
            output.replay_gain,
            output.exclusive,
            output.device == "auto"
        )),
    );
    drop(current.take());
    let session = MusicSession::start(exe, output, track(), seconds, volume, filter, checkpoint)?;
    let snapshot = session.snapshot()?;
    *current = Some(PlaybackSession::Music(session));
    Ok(Route::Started(snapshot))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NextTrack {
    copy_id: Option<String>,
    path: Option<String>,
    edition_id: String,
    song_id: Option<u64>,
}

async fn resolve(window: &tauri::WebviewWindow, next: NextTrack) -> Result<Track, AppError> {
    if let (Some(copy_id), Some(path)) = (next.copy_id, next.path) {
        if crate::local_files::is_audio(&path) && Path::new(&path).is_absolute() {
            let library = window.state::<LibraryState>().inner().clone();
            let binding = crate::local_files::find(library, copy_id.clone(), path.clone()).await?;
            if Path::new(&path).is_file() {
                return Ok(Track {
                    source: PlaybackSource {
                        mount_point: copy_id,
                        media_token: "local-audio".into(),
                        playlist: format!("local:{path}"),
                        label: binding.label,
                    },
                    location: path,
                });
            }
        }
    }
    let song = next
        .song_id
        .ok_or_else(|| error("下一首本地音频不可用。"))?;
    let (source, stream) =
        crate::netease_playback::resolve_song(window, next.edition_id, song).await?;
    if stream.preview {
        return Err(error("下一首仅可试听，跳过预读。"));
    }
    Ok(Track {
        source,
        location: stream.url,
    })
}

#[tauri::command]
pub async fn music_prepare_next(
    window: tauri::WebviewWindow,
    session_id: String,
    next: Option<NextTrack>,
    intent: u64,
) -> Result<(), AppError> {
    let player = window.state::<PlaybackState>().inner().clone();
    let state = player.clone();
    let id = session_id.clone();
    let generation = tauri::async_runtime::spawn_blocking(move || {
        let mut current = state.lock().map_err(|_| error("播放服务不可用。"))?;
        match current.as_mut() {
            Some(PlaybackSession::Music(s)) => s.reset_next(&id, intent),
            _ => Ok(None),
        }
    })
    .await
    .map_err(|_| error("更新预读任务失败。"))??;
    let (Some(version), Some(request)) = (generation, next) else {
        return Ok(());
    };
    let track = resolve(&window, request).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let current = player.lock().map_err(|_| error("播放服务不可用。"))?;
        if let Some(PlaybackSession::Music(s)) = current.as_ref() {
            s.prepare(&session_id, version, track)?;
        }
        Ok(())
    })
    .await
    .map_err(|_| error("下一首未能预读。"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vlc_handles_device_selection_and_both_gain_modes() {
        let mut settings = Output::default();
        assert_eq!(vlc_output(&settings).unwrap(), Some(MusicOutput::default()));
        let device = uuid::Uuid::new_v4();
        settings.device = format!("wasapi/{}", device.braced());
        for (gain, mapped) in [
            (Gain::No, vlc::Gain::Off),
            (Gain::Track, vlc::Gain::Track),
            (Gain::Album, vlc::Gain::Album),
        ] {
            settings.replay_gain = gain;
            assert_eq!(
                vlc_output(&settings).unwrap(),
                Some(MusicOutput {
                    device: Some(device),
                    gain: mapped
                })
            );
        }
        settings.gapless = true;
        assert_eq!(vlc_output(&settings).unwrap(), None);
        settings.gapless = false;
        settings.exclusive = true;
        assert_eq!(vlc_output(&settings).unwrap(), None);
    }
}
