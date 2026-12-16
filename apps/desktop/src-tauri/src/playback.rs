use crate::{
    commands::LibraryState,
    optical::{verify_disc, OpticalState},
};
use discatelier_contracts::*;
use discatelier_player_mpv::{Checkpoint, MpvProbe, MpvSession};
use std::sync::{Arc, Mutex};
use tauri::Manager;

use crate::playback_backend::PlaybackSession;
pub type PlaybackState = Arc<Mutex<Option<PlaybackSession>>>;
/// The session the user agreed to replace (None means the player was idle).
#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackGuard {
    pub(crate) session_id: Option<String>,
    #[serde(default)]
    pub(crate) switch_audio: bool,
}
impl PlaybackGuard {
    pub fn verify(&self, current: Option<&PlaybackSession>) -> Result<(), AppError> {
        if let Some(snapshot) = current.map(PlaybackSession::snapshot).transpose()? {
            if snapshot.phase.active() && Some(snapshot.session_id.as_str()) != self.session_id.as_deref() {
                return Err(AppError::new("player", "当前播放已改变，请重新选择播放内容。"));
            }
        }
        Ok(())
    }
}
pub fn active(state: &PlaybackState) -> Result<bool, AppError> {
    state
        .lock()
        .map_err(|_| AppError::new("player", "播放服务不可用。"))?
        .as_ref()
        .map(|session| session.snapshot().map(|s| s.phase.active()))
        .transpose()
        .map(|s| s.unwrap_or(false))
}
pub fn shutdown(state: &PlaybackState) {
    let session = state.lock().ok().and_then(|mut current| current.take());
    drop(session);
}
#[tauri::command]
pub async fn playback_start(
    optical: tauri::State<'_, OpticalState>,
    window: tauri::WebviewWindow,
    mount_point: String,
    token: String,
    playlist: String,
    resume_seconds: f64,
    resume_title: Option<i32>,
    resume_duration: Option<f64>,
    guard: Option<PlaybackGuard>,
) -> Result<PlaybackSnapshot, AppError> {
    if window
        .state::<crate::playback_exit::PlaybackExit>()
        .is_closing()
    {
        return Err(AppError::new("player", "应用正在关闭。"));
    }
    let player = window.state::<PlaybackState>().inner().clone();
    let library = window.state::<LibraryState>().inner().clone();
    let cd_metadata = optical.inner().clone();
    let video_window = window
        .state::<crate::video_surface::VideoSurface>()
        .handle();
    let resources = window.clone();
    crate::optical::run(optical.inner().clone(), move |directory| {
        let mut current = player
            .lock()
            .map_err(|_| AppError::new("player", "播放服务不可用。"))?;
        let settings = crate::playback_settings::read(directory)?;
        #[cfg(feature = "performance-harness")]
        let fixture = crate::playback_fixture::resolve(directory, &mount_point, &token, &playlist)?;
        #[cfg(feature = "performance-harness")]
        let source = match &fixture {
            Some((source, _)) => source.clone(),
            None => verify_disc(&mount_point, &token, &playlist)?,
        };
        #[cfg(not(feature = "performance-harness"))]
        let source = verify_disc(&mount_point, &token, &playlist)?;
        let mut source = source;
        if source.playlist == BD_MENU {
            if let (Some(title), Some(duration)) = (resume_title, resume_duration) {
                let root = std::path::PathBuf::from(format!("{}/", source.mount_point));
                if let Some(route) = discatelier_optical_windows::title_playlist::for_bookmark(&root, title, duration) {
                    source.playlist = route;
                }
            }
        }
        let direct = discatelier_player_vlc::is_bluray_playlist(&source.playlist);
        #[cfg(feature = "performance-harness")]
        let direct = direct && fixture.is_none();
        let cd_history = cd_metadata.clone();
        let checkpoint: Checkpoint = Arc::new(move |snapshot| {
            let record = PlaybackRecord::from(&crate::cd_metadata::decorate_snapshot(
                &cd_history,
                snapshot.clone(),
            ));
            let mut library = library
                .lock()
                .map_err(|_| AppError::new("history", "收藏库不可访问。"))?;
            library
                .as_mut()
                .map_err(|e| e.clone())?
                .save_playback(&record)
        });
        let disc_menu = source.playlist == discatelier_player_vlc::DVD_MENU
            || source.playlist == discatelier_player_vlc::BD_MENU;
        let vlc = direct || disc_menu || discatelier_player_vlc::cd_track(&source.playlist).is_some();
        let vlc_video = disc_menu || direct;
        let playlist_duration = if direct {
            let root = std::path::PathBuf::from(format!("{}/", source.mount_point));
            Some(discatelier_optical_windows::bluray::playlist(&root, &source.playlist)?.duration_seconds)
        } else { None };
        let read_ahead = vlc_video && crate::subtitles::models::read(directory)
            .is_ok_and(|p| p.disc_read_ahead);
        let vlc_path = if vlc {
            Some(crate::playback_settings::vlc_path(window.app_handle(), &settings)?)
        } else {
            None
        };
        // VLC's video inputs need a visible native surface before the input
        // starts; the normal player viewport follows right after.
        if let Some(guard) = guard { guard.verify(current.as_ref())?; }
        if vlc_video {
            crate::video_surface::prepare(&resources)?;
        }
        // Verification completes before the current playback is replaced.
        drop(current.take());
        let started = (|| -> Result<(PlaybackSession, PlaybackSnapshot), AppError> {
            let session = if let Some(path) = vlc_path {
                PlaybackSession::Vlc(discatelier_player_vlc::VlcSession::start(
                    path,
                    video_window,
                    source,
                    resume_seconds,
                    resume_title,
                    playlist_duration,
                    read_ahead,
                    checkpoint,
                )?)
            } else {
                if resume_title.is_some() {
                    return Err(AppError::new("validation", "BD 不使用 DVD 标题编号。"));
                }
                let (libaacs, libbdplus) = crate::optical::bluray_libraries(&resources)?;
                let config = MpvProbe::configured(&settings)?
                    .with_bluray_libraries(libaacs, libbdplus)?
                    .embedded(video_window)?;
                #[cfg(feature = "performance-harness")]
                let config = match fixture {
                    Some((_, file)) => config.with_fixture(file)?,
                    None => config,
                };
                PlaybackSession::Mpv(MpvSession::start(
                    config,
                    source,
                    resume_seconds,
                    directory.to_owned(),
                    checkpoint,
                )?)
            };
            let mut snapshot =
                crate::cd_metadata::decorate_snapshot(&cd_metadata, session.snapshot()?);
            let _ = crate::playback_memory::apply(&session, &mut snapshot, &directory);
            if let Ok(equalizer) = crate::equalizer::read(&directory) {
                let _ = crate::equalizer::apply(&session, &snapshot, &equalizer);
            }
            Ok((session, snapshot))
        })();
        match started {
            Ok((session, snapshot)) => {
                *current = Some(session);
                Ok(snapshot)
            }
            Err(error) => {
                // Do not leave the pre-showed video surface covering the panel.
                if vlc_video {
                    let _ = crate::video_surface::hide(&resources);
                }
                Err(error)
            }
        }
    })
    .await
}
#[tauri::command]
pub async fn playback_start_local(
    window: tauri::WebviewWindow,
    copy_id: String,
    path: String,
    resume_seconds: Option<f64>,
    guard: Option<PlaybackGuard>,
) -> Result<PlaybackSnapshot, AppError> {
    if window
        .state::<crate::playback_exit::PlaybackExit>()
        .is_closing()
    {
        return Err(AppError::new("player", "应用正在关闭。"));
    }
    let player = window.state::<PlaybackState>().inner().clone();
    let library = window.state::<LibraryState>().inner().clone();
    let directory = window
        .state::<crate::data_location::DataLocation>()
        .0
        .clone();
    let binding = crate::local_files::find(library.clone(), copy_id.clone(), path.clone()).await?;
    let video_window = window
        .state::<crate::video_surface::VideoSurface>()
        .handle();
    let audio = crate::local_files::is_audio(&path);
    let source = PlaybackSource {
        mount_point: copy_id.clone(),
        media_token: if audio { "local-audio" } else { "local-video" }.into(),
        playlist: format!("local:{path}"),
        label: binding.label,
    };
    let checkpoint: Checkpoint = Arc::new(move |snapshot| {
        let record = PlaybackRecord::from(snapshot);
        let mut library = library
            .lock()
            .map_err(|_| AppError::new("history", "收藏库不可访问。"))?;
        library
            .as_mut()
            .map_err(|error| error.clone())?
            .save_playback(&record)
    });
    if !std::path::Path::new(&path).is_file() {
        return Err(AppError::new("local-file-missing", "本地文件不存在。"));
    }
    let output = if audio {
        let app = window.app_handle().clone();
        let state = player.clone();
        let expected = guard.clone();
        let dir = directory.clone();
        let local = source.clone();
        let location = path.clone();
        let record = checkpoint.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            crate::music_output::launch(
                &app, &state, expected.as_ref(), &dir, &local, &location,
                resume_seconds.unwrap_or_default(), record,
            )
        }).await.map_err(|_| AppError::new("player", "启动音频输出失败。"))??;
        match result {
            crate::music_output::Route::Started(snapshot) => return Ok(snapshot),
            crate::music_output::Route::Vlc(output) => output,
        }
    } else {
        Default::default()
    };
    let settings = crate::playback_settings::read(&directory)?;
    let vlc = crate::playback_settings::vlc_path(window.app_handle(), &settings)?;
    if let Some(guard) = guard.as_ref().filter(|g| g.switch_audio) {
        let id = guard.session_id.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            crate::music_handoff::switch(&player, id, vlc, 0, source, None, checkpoint, &directory)
        }).await.map_err(|_| AppError::new("player", "切换本地音源失败。"))?;
    }
    let mut current = player.lock().map_err(|_| AppError::new("player", "播放服务不可用。"))?;
    if let Some(guard) = guard { guard.verify(current.as_ref())?; }
    drop(current.take());
    #[cfg(feature = "video-enhancement")]
    if !audio {
        crate::enhancement::prepare(&directory, &copy_id);
        let external = crate::enhancement::engine::external(&vlc);
        crate::logging::write("info", "playback", if external {
            "本地视频 · 外置 VLC，无法加载 AI 插帧滤镜"
        } else { "本地视频 · 内置 VLC" }, None);
    }
    let session = discatelier_player_vlc::VlcSession::start_with_output(
        vlc,
        if audio { 0 } else { video_window },
        source,
        None,
        resume_seconds.unwrap_or_default(),
        checkpoint,
        None,
        output,
    )?;
    let session = PlaybackSession::Vlc(session);
    let mut snapshot = session.snapshot()?;
    let _ = crate::playback_memory::apply(&session, &mut snapshot, &directory);
    if let Ok(equalizer) = crate::equalizer::read(&directory) {
        let _ = crate::equalizer::apply(&session, &snapshot, &equalizer);
    }
    *current = Some(session);
    Ok(snapshot)
}
#[tauri::command]
pub async fn playback_snapshot(
    playback: tauri::State<'_, PlaybackState>,
    optical: tauri::State<'_, OpticalState>,
) -> Result<Option<PlaybackSnapshot>, AppError> {
    let playback = playback.inner().clone();
    let optical = optical.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        playback
            .lock()
            .map_err(|_| AppError::new("player", "播放服务不可用。"))?
            .as_ref()
            .map(|s| {
                s.snapshot()
                    .map(|snapshot| crate::cd_metadata::decorate_snapshot(&optical, snapshot))
            })
            .transpose()
    })
    .await
    .map_err(|_| AppError::new("player", "播放状态不可读取。"))?
}
#[tauri::command]
pub async fn playback_control(
    playback: tauri::State<'_, PlaybackState>,
    session_id: String,
    control: PlaybackControl,
) -> Result<(), AppError> {
    let playback = playback.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let current = playback
            .lock()
            .map_err(|_| AppError::new("player", "播放服务不可用。"))?;
        current
            .as_ref()
            .ok_or_else(|| AppError::new("session", "没有正在播放的会话。"))?
            .control(&session_id, control)
    })
    .await
    .map_err(|_| AppError::new("player", "播放操作未完成。"))?
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    #[serde(flatten)]
    record: PlaybackRecord,
    collection_title: Option<String>,
    disc_label: Option<String>,
}

#[tauri::command]
pub async fn playback_history(
    library: tauri::State<'_, LibraryState>,
    current: Option<PlaybackRecord>,
) -> Result<Vec<HistoryEntry>, AppError> {
    crate::commands::run(library.inner().clone(), move |service| {
        let mut rows = service.playback_history()?;
        if let Some(current) = current {
            rows.retain(|row| row.session_id != current.session_id);
            rows.insert(0, current);
        }
        rows.into_iter().map(|record| {
            let (collection_title, disc_label) = service.playback_collection(&record.source)?
                .map(|(title, disc)| (Some(title), disc)).unwrap_or_default();
            Ok(HistoryEntry { record, collection_title, disc_label })
        }).collect()
    })
    .await
}
