use crate::{
    commands::{self, LibraryState},
    data_location::DataLocation,
    integration_settings,
    playback::PlaybackState,
    playback_backend::PlaybackSession,
};
use discatelier_contracts::{AppError, PlaybackRecord, PlaybackSnapshot, PlaybackSource};
use discatelier_provider_netease as provider;
use std::sync::Arc;
use tauri::Manager;

fn requires_stop(phase: &discatelier_contracts::PlaybackPhase, source: &PlaybackSource) -> bool {
    phase.active()
        && !source.playlist.starts_with("netease-song:")
        && source.media_token != "local-audio"
}

pub async fn resolve_song(
    window: &tauri::WebviewWindow,
    edition_id: String,
    song_id: u64,
) -> Result<(PlaybackSource, provider::SongStream), AppError> {
    let library = window.state::<LibraryState>().inner().clone();
    let directory = window.state::<DataLocation>().0.clone();
    let runtime = window
        .state::<Arc<discatelier_netease_runtime::Runtime>>()
        .inner()
        .clone();
    let edition = edition_id.clone();
    let (media_token, title) = commands::run(library.clone(), move |service| {
        let albums = service.music_albums(&edition)?;
        let links = service.song_links(&edition)?;
        let track = links
            .iter()
            .find(|l| l.song.id == song_id)
            .map(|l| &l.song)
            .or_else(|| {
                albums
                    .iter()
                    .flat_map(|a| &a.album.tracks)
                    .find(|t| t.id == song_id)
            })
            .ok_or_else(|| AppError::new("netease", "歌曲关联已改变，请重新打开收藏资料。"))?;
        Ok((
            if albums.len() == 1 {
                albums[0].album.album_id.to_string()
            } else {
                edition
            },
            track.title.clone(),
        ))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        let settings = integration_settings::read(&directory)?;
        let stream = if settings.netease_mode == integration_settings::NeteaseMode::Builtin {
            let mut arguments = serde_json::json!({"id":song_id});
            if let Some(cookie) = crate::netease_auth::credentials::playback_cookie()? {
                arguments["cookie"] = cookie.into();
            }
            provider::parse_song_stream(runtime.request("songUrl", arguments)?, song_id)?
        } else {
            provider::song_stream(&settings.netease_base_url, song_id)?
        };
        let source = PlaybackSource {
            mount_point: edition_id,
            media_token,
            playlist: format!("netease-song:{song_id}"),
            label: if stream.preview {
                format!("{title} · 试听")
            } else {
                title
            },
        };
        Ok((source, stream))
    })
    .await
    .map_err(|_| AppError::new("player", "无法获取网易云音源。"))?
}

#[tauri::command]
pub async fn netease_play(
    window: tauri::WebviewWindow,
    edition_id: String,
    song_id: u64,
    resume_seconds: Option<f64>,
    guard: Option<crate::playback::PlaybackGuard>,
) -> Result<PlaybackSnapshot, AppError> {
    let library = window.state::<LibraryState>().inner().clone();
    let directory = window.state::<DataLocation>().0.clone();
    let player = window.state::<PlaybackState>().inner().clone();
    let video_window = window
        .state::<crate::video_surface::VideoSurface>()
        .handle();
    let app = window.app_handle().clone();
    let (source, stream) = resolve_song(&window, edition_id, song_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        if app
            .state::<crate::playback_exit::PlaybackExit>()
            .is_closing()
        {
            return Err(AppError::new("player", "应用正在关闭。"));
        }
        let checkpoint = Arc::new(move |snapshot: &PlaybackSnapshot| {
            let mut library = library
                .lock()
                .map_err(|_| AppError::new("history", "收藏库不可访问。"))?;
            library
                .as_mut()
                .map_err(|e| e.clone())?
                .save_playback(&PlaybackRecord::from(snapshot))
        });
        if stream.preview && guard.as_ref().is_some_and(|g| g.switch_audio) {
            return Err(AppError::new("netease", "当前仅可试听，已保留原音源。"));
        }
        let output = match crate::music_output::launch(
            &app,
            &player,
            guard.as_ref(),
            &directory,
            &source,
            &stream.url,
            resume_seconds.unwrap_or_default(),
            checkpoint.clone(),
        )? {
            crate::music_output::Route::Started(snapshot) => return Ok(snapshot),
            crate::music_output::Route::Vlc(output) => output,
        };
        let playback = crate::playback_settings::read(&directory)?;
        let vlc = crate::playback_settings::vlc_path(&app, &playback)?;
        if let Some(guard) = guard.as_ref().filter(|g| g.switch_audio) {
            return crate::music_handoff::switch(
                &player,
                guard.session_id.clone(),
                vlc,
                video_window,
                source,
                Some(stream.url),
                checkpoint,
                &directory,
            );
        }
        let mut current = player
            .lock()
            .map_err(|_| AppError::new("player", "播放服务不可用。"))?;
        if let Some(guard) = guard {
            guard.verify(current.as_ref())?;
        } else if current.as_ref().is_some_and(|s| {
            s.snapshot()
                .is_ok_and(|s| requires_stop(&s.phase, &s.source))
        }) {
            return Err(AppError::new("player", "请先停止当前光盘播放。"));
        }
        drop(current.take());
        let session = discatelier_player_vlc::VlcSession::start_with_output(
            vlc,
            video_window,
            source,
            Some(stream.url),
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
    })
    .await
    .map_err(|_| AppError::new("player", "网易云播放未完成。"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use discatelier_contracts::PlaybackPhase;
    #[test]
    fn netease_can_replace_local_music_but_preserves_the_disc_stop_gate() {
        for phase in [
            PlaybackPhase::Playing,
            PlaybackPhase::Paused,
            PlaybackPhase::Loading,
        ] {
            for (token, playlist, blocked) in [
                ("local-audio", "local:test.flac", false),
                ("album", "netease-song:42", false),
                ("disc", "cd-track:1", true),
                ("disc", "dvd", true),
            ] {
                let source = PlaybackSource {
                    mount_point: String::new(),
                    media_token: token.into(),
                    playlist: playlist.into(),
                    label: String::new(),
                };
                assert_eq!(requires_stop(&phase, &source), blocked);
                assert!(!requires_stop(&PlaybackPhase::Stopped, &source));
            }
        }
    }
}
