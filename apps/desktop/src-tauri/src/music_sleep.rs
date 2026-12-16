//! Wall-clock stop remains armed while WebView2 timers are throttled in the tray.
use crate::playback::PlaybackState;
use discatelier_contracts::{AppError, PlaybackControl};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static TIMER: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[tauri::command]
pub fn music_sleep(
    playback: tauri::State<'_, PlaybackState>,
    minutes: Option<u32>,
) -> Result<Option<u64>, AppError> {
    if minutes.is_some_and(|m| !(1..=1440).contains(&m)) {
        return Err(AppError::new("music-sleep", "请填写 1 到 1440 分钟。"));
    }
    let mut task = TIMER
        .lock()
        .map_err(|_| AppError::new("music-sleep", "无法设置定时停止。"))?;
    if let Some(old) = task.take() {
        old.abort();
    }
    let Some(minutes) = minutes else {
        return Ok(None);
    };
    let deadline = now_ms() + u64::from(minutes) * 60_000;
    let player = playback.inner().clone();
    *task = Some(tauri::async_runtime::spawn(async move {
        loop {
            let remaining = deadline.saturating_sub(now_ms());
            if remaining == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(remaining.min(1000))).await;
        }
        let Ok(guard) = player.lock() else { return };
        let Some(session) = guard.as_ref() else {
            return;
        };
        let Ok(s) = session.snapshot() else { return };
        if s.phase.active()
            && (s.source.media_token == "local-audio"
                || s.source.playlist.starts_with("cd-track:")
                || s.source.playlist.starts_with("netease-song:"))
        {
            let _ = session.control(&s.session_id, PlaybackControl::Stop);
        }
    }));
    Ok(Some(deadline))
}
