pub mod benchmark;
pub mod engine;
mod measurement;
mod model_source;
pub mod models;
mod preferences;

use crate::{data_location::DataLocation, playback::PlaybackState};
use discatelier_contracts::AppError;
use discatelier_player_vlc::interpolation;
use preferences::{Library, Options};
use serde::Serialize;
use std::path::Path;
use tauri::State;

fn error(message: &str) -> AppError {
    AppError::new("interpolation", message)
}

// Called after the old session stops while PlaybackState is locked. Invalid
// preferences must not prevent playback or reuse the previous work's options.
pub fn prepare(directory: &Path, copy: &str) {
    let choices = Library::read(directory).unwrap_or_default();
    interpolation::configure(
        &model_source::active(directory),
        choices.for_copy(copy).word(),
    );
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    preferences: Options,
    remembered: bool,
    installed: bool,
    can_restore: bool,
    runtime: bool,
    external_vlc: bool,
}

#[tauri::command]
pub async fn enhancement_settings(
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    copy_id: Option<String>,
) -> Result<Status, AppError> {
    let directory = directory.0.clone();
    let player = player.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let external_vlc = if copy_id.is_some() {
            let current = player.lock().map_err(|_| error("播放服务不可用。"))?;
            matches!(current.as_ref(), Some(crate::playback_backend::PlaybackSession::Vlc(v)) if v.local_engine().is_some_and(engine::external))
        } else {
            engine::external(Path::new(&crate::playback_settings::read(&directory)?.vlc_library))
        };
        let choices = Library::read(&directory)?;
        let custom = copy_id.as_ref().and_then(|id| choices.copies.get(id));
        let runtime = std::env::current_exe()
            .ok()
            .is_some_and(|exe| exe.parent().is_some_and(interpolation::runtime_verified));
        let active = model_source::active(&directory);
        let installed = interpolation::models_verified(&active);
        let can_restore = !installed
            && active == directory
            && model_source::bundled().is_some_and(|root| interpolation::models_verified(&root));
        Ok(Status {
            preferences: custom.copied().unwrap_or(choices.global),
            remembered: custom.is_some(),
            installed,
            can_restore,
            external_vlc,
            runtime,
        })
    })
    .await
    .map_err(|_| error("无法检查插帧组件。"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    source_fps: Option<f64>,
    values: [i32; 5],
    fps: Option<f64>,
}

#[tauri::command]
pub fn enhancement_metrics(
    player: State<'_, PlaybackState>,
    session_id: Option<String>,
) -> Metrics {
    let (fps, source_fps) = session_id
        .and_then(|id| {
            let current = player.try_lock().ok()?;
            match current.as_ref()? {
                crate::playback_backend::PlaybackSession::Vlc(session) => {
                    Some((session.display_fps(&id), session.source_fps(&id)))
                }
                _ => None,
            }
        })
        .unwrap_or_default();
    Metrics {
        values: interpolation::metrics(),
        fps,
        source_fps,
    }
}

#[tauri::command]
pub async fn enhancement_save(
    directory: State<'_, DataLocation>,
    player: State<'_, PlaybackState>,
    session_id: Option<String>,
    preferences: Options,
    remember: bool,
) -> Result<Options, AppError> {
    preferences.validate()?;
    let current = player.lock().map_err(|_| error("播放服务不可用。"))?;
    let snapshot = current.as_ref().map(|p| p.snapshot()).transpose()?;
    let active = snapshot
        .as_ref()
        .filter(|s| s.phase.active() && s.source.media_token == "local-video");
    let mut choices = Library::read(&directory.0)?;
    if let Some(id) = session_id {
        let s = active
            .filter(|s| s.session_id == id)
            .ok_or_else(|| error("播放内容已切换。"))?;
        let copy = &s.source.mount_point;
        if choices.remember(copy, preferences, remember) {
            choices.write(&directory.0)?;
        }
        // Removing the override only changes the next playback.
        interpolation::configure_live(
            &model_source::active(&directory.0),
            preferences.word(),
            &s.session_id,
        );
        return Ok(preferences);
    } else {
        choices.global = preferences;
    }
    choices.write(&directory.0)?;
    if let Some(s) = active {
        let applied = choices.for_copy(&s.source.mount_point);
        interpolation::configure_live(
            &model_source::active(&directory.0),
            applied.word(),
            &s.session_id,
        );
    }
    Ok(preferences)
}
