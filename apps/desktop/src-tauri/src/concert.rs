use base64::{engine::general_purpose::STANDARD, Engine};
use discatelier_contracts::AppError;
use discatelier_netease_runtime::Runtime;
use discatelier_player_vlc::captions::{Capture, MUSIC_WINDOW_SAMPLES};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::Manager;

pub mod analysis;
mod phrases;
mod speech;
pub use speech::Speech;

#[tauri::command]
pub fn concert_chapters(session: String) -> Option<Vec<(u64, String)>> {
    Capture::current(&session).ok()?.local_chapters()
}

fn audible(samples: &[i16]) -> bool {
    samples.len() == MUSIC_WINDOW_SAMPLES && samples.iter().any(|v| v.unsigned_abs() > 100)
}

// Match the dependency's mono 8kHz input. Do not send silent windows.
fn downsample(samples: &[i16]) -> Option<String> {
    if !audible(samples) {
        return None;
    }
    let mut bytes = Vec::with_capacity(MUSIC_WINDOW_SAMPLES);
    for pair in samples.chunks_exact(2) {
        let value = ((pair[0] as i32 + pair[1] as i32) / 2) as i16;
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    Some(STANDARD.encode(bytes))
}

#[tauri::command]
pub async fn concert_match(
    session: String,
    enabled: bool,
    classify: bool,
    lookup: bool,
    app: tauri::AppHandle,
    speech: tauri::State<'_, Speech>,
    runtime: tauri::State<'_, Arc<Runtime>>,
) -> Result<Value, AppError> {
    if !enabled {
        speech.close(&session);
    }
    let capture = Capture::current(&session)
        .map_err(|_| AppError::new("concert", "自动识曲需要内置 VLC。"))?;
    let generation = capture.generation();
    let samples = capture.music_window(enabled)?;
    if samples.len() != MUSIC_WINDOW_SAMPLES {
        return Ok(Value::Null);
    }
    if !audible(&samples) {
        return Ok(json!({"hits": null, "talking": false, "steady": false, "level": 0}));
    }
    let detector = if classify {
        app.path()
            .resource_dir()
            .ok()
            .and_then(|root| speech.open(&session, root.join("whisper")))
    } else {
        None
    };
    let service = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if capture.generation() != generation {
            return Ok(Value::Null);
        }
        let (pauses, level) = speech::levels(&samples);
        let talking = detector.is_some_and(|d| d.talking(&samples, pauses));
        if capture.generation() != generation {
            return Ok(Value::Null);
        }
        let hits = if lookup {
            let Some(pcm) = downsample(&samples) else {
                return Ok(Value::Null);
            };
            service.request("concertMatch", json!({ "pcm": pcm }))?
        } else {
            Value::Null
        };
        Ok(if capture.generation() == generation {
            json!({ "hits": hits, "talking": talking, "steady": !pauses, "level": level })
        } else {
            Value::Null
        })
    })
    .await
    .map_err(|_| AppError::new("concert", "识曲任务已中断。"))?
}

#[tauri::command]
pub async fn concert_playlist(
    id: u64,
    runtime: tauri::State<'_, Arc<Runtime>>,
) -> Result<Value, AppError> {
    let service = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        service.request("concertPlaylist", json!({ "id": id }))
    })
    .await
    .map_err(|_| AppError::new("concert", "读取歌单已中断。"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn concert_audio_is_bounded_mono_pcm() {
        assert!(downsample(&[200; 64]).is_none());
        assert!(downsample(&vec![0; 3 * 16_000]).is_none());
        assert!(downsample(&vec![200; 8 * 16_000]).is_none());
        let pcm = downsample(&vec![i16::MIN; 3 * 16_000]).unwrap();
        assert_eq!(pcm.len(), 64_000);
        assert_eq!(STANDARD.decode(pcm).unwrap(), [0, 128].repeat(3 * 8_000));
    }
}
