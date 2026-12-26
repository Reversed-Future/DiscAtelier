use super::{phrases::Votes, speech};
use crate::{
    data_location::DataLocation,
    playback::PlaybackState,
    subtitles::{
        self,
        singing::{self, Audio, Singer},
        Detector,
    },
};
use discatelier_contracts::AppError;
use discatelier_netease_runtime::Runtime;
use discatelier_player_vlc::captions::{Capture, MUSIC_WINDOW_SAMPLES};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};
use tauri::Manager;

const SECOND: usize = 32000;
fn error(msg: &str) -> AppError {
    AppError::new("concert", msg)
}
fn stale() -> AppError {
    error("演唱会识别已停止。")
}

#[derive(Default)]
pub struct Analysis(Mutex<Option<Arc<Job>>>);
pub(super) struct Job {
    id: String,
    audio: Option<Audio>,
    session: String,
    duration: u64,
    pub dir: PathBuf,
    pub stop: AtomicBool,
    pub last: Mutex<Option<Instant>>,
    detector: Detector,
    models: Vec<Singer>,
    live: Mutex<Live>,
}
#[derive(Default)]
struct Live {
    section: Option<u64>,
    generation: u64,
    previous: Option<u64>,
    bytes: Vec<u8>,
    votes: Votes,
}
impl Job {
    fn new(
        id: String,
        session: String,
        root: PathBuf,
        dir: PathBuf,
        audio: Option<Audio>,
        duration: u64,
    ) -> Result<Self, AppError> {
        let models = singing::installed(&root);
        if models.is_empty() {
            return Err(error("请先在设置 → 视频字幕中下载 Whisper 或 Qwen3-ASR。"));
        }
        Ok(Self {
            id,
            session,
            dir,
            audio,
            duration,
            models,
            stop: AtomicBool::new(false),
            last: Mutex::default(),
            detector: Detector::default(),
            live: Mutex::default(),
        })
    }
    pub fn check(&self) -> Result<(), AppError> {
        if self.stop.load(Ordering::Acquire) {
            return Err(stale());
        }
        #[cfg(test)]
        if self.session.is_empty() {
            return Ok(());
        }
        Capture::current(&self.session).map(|_| ())
    }
    fn scan(&self, start: u64) -> Result<Vec<Value>, AppError> {
        self.check()?;
        let audio = self.audio.as_ref().ok_or_else(stale)?;
        let length = 120.min(self.duration.saturating_sub(start));
        if length < 3 {
            return Ok(vec![]);
        }
        let pcm = audio.read(start, length, &self.stop)?;
        let mut features = Vec::new();
        for chunk in pcm.chunks_exact(SECOND * 3) {
            self.check()?;
            let samples: Vec<_> = chunk
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]))
                .collect();
            let (pauses, level) = speech::levels(&samples);
            let talking = pauses
                && self
                    .detector
                    .analyze(&self.dir, chunk, &self.stop)?
                    .is_some_and(|f| f.iter().filter(|&&v| v == b'1').count() >= 20);
            features.push(json!({"level":level,"steady":!pauses,"talking":talking}));
        }
        if features.len() + 1 < (length / 3) as usize {
            return Err(error("音轨读取不完整，已保留原有分段。"));
        }
        Ok(features)
    }
    fn identify(&self, start: u64, end: u64, service: &Runtime) -> Result<Option<Value>, AppError> {
        self.check()?;
        let audio = self.audio.as_ref().ok_or_else(stale)?;
        let length = end.min(self.duration).saturating_sub(start).min(14 * 22);
        if length < 28 {
            return Ok(None);
        }
        let mut votes = Votes::default();
        // Batch reads to avoid spawning a decoder for every phrase. At most 2.24 MB per read.
        for offset in (0..length).step_by(70) {
            self.check()?;
            let n = 70.min(length - offset);
            if n < 14 {
                break;
            }
            let pcm = audio.read(start + offset, n, &self.stop)?;
            for (i, chunk) in pcm.chunks_exact(14 * SECOND).enumerate() {
                if votes.full() {
                    return Ok(None);
                }
                let at = start + offset + i as u64 * 14;
                if let Some(hit) = votes.identify(self, &self.models, service, chunk, at)? {
                    return Ok(Some(hit));
                }
            }
        }
        Ok(None)
    }

    // Optical playback: read the non-consuming music tap, never the subtitle buffer.
    fn listen(&self, section: u64, now: u64, service: &Runtime) -> Result<Option<Value>, AppError> {
        self.check()?;
        let capture = Capture::current(&self.session)?;
        let generation = capture.generation();
        let mut live = self.live.lock().map_err(|_| stale())?;
        if live.section != Some(section)
            || live.generation != generation
            || live.previous.is_some_and(|t| now < t)
        {
            *live = Live {
                section: Some(section),
                generation,
                ..Default::default()
            };
        }
        if live.votes.full()
            || now < section.saturating_add(3)
            || live.previous.is_some_and(|t| now < t.saturating_add(3))
        {
            return Ok(None);
        }
        let samples = capture.music_window(true)?;
        if samples.len() != MUSIC_WINDOW_SAMPLES {
            return Ok(None);
        }
        if live.previous.is_some_and(|t| now > t.saturating_add(5)) {
            live.bytes.clear();
        }
        live.previous = Some(now);
        live.bytes
            .extend(samples.iter().flat_map(|v| v.to_le_bytes()));
        if live.bytes.len() < 14 * SECOND {
            return Ok(None);
        }
        let bytes = std::mem::take(&mut live.bytes);
        let hit = live.votes.identify(
            self,
            &self.models,
            service,
            &bytes[..14 * SECOND],
            now.saturating_sub(15),
        )?;
        Ok(if capture.generation() == generation {
            hit
        } else {
            None
        })
    }
}
impl Analysis {
    pub(crate) fn uses_model(&self, id: &str) -> bool {
        self.0.lock().is_ok_and(|slot| {
            slot.as_ref().is_some_and(|job| job.models.iter().any(|model| model.id == id))
        })
    }

    fn get(&self, id: &str) -> Result<Arc<Job>, AppError> {
        self.0
            .lock()
            .map_err(|_| stale())?
            .as_ref()
            .filter(|j| j.id == id)
            .cloned()
            .ok_or_else(stale)
    }
}
#[tauri::command]
pub fn concert_begin(
    session: String,
    track_id: i64,
    app: tauri::AppHandle,
    directory: tauri::State<'_, DataLocation>,
    playback: tauri::State<'_, PlaybackState>,
    state: tauri::State<'_, Analysis>,
) -> Result<String, AppError> {
    let s = subtitles::snapshot(&playback)?;
    if s.session_id != session || !s.phase.active() || s.selected_audio != Some(track_id) {
        return Err(stale());
    }
    Capture::current(&session)?;
    let plain = |path: PathBuf| PathBuf::from(path.to_string_lossy().trim_start_matches(r"\\?\"));
    let resource = plain(app.path().resource_dir().map_err(|_| stale())?);
    let audio = if s.source.media_token == "local-video" {
        let video = PathBuf::from(s.source.playlist.strip_prefix("local:").ok_or_else(stale)?);
        if !video.is_file() {
            return Err(error("无法读取本地视频。"));
        }
        let track = s
            .audio_tracks
            .iter()
            .position(|t| t.id == track_id)
            .ok_or_else(stale)?
            + 1;
        Some(Audio {
            video,
            track,
            mpv: resource.join("mpv/mpv.exe"),
        })
    } else {
        None
    };
    let id = uuid::Uuid::new_v4().to_string();
    let job = Job::new(
        id.clone(),
        session,
        plain(directory.0.clone()),
        resource.join("whisper"),
        audio,
        s.duration_seconds.unwrap_or_default().ceil() as u64,
    )?;
    if let Some(old) = state.0.lock().map_err(|_| stale())?.replace(Arc::new(job)) {
        old.stop.store(true, Ordering::Release);
        tauri::async_runtime::spawn_blocking(move || drop(old));
    }
    Ok(id)
}
#[tauri::command]
pub fn concert_cancel(id: String, state: tauri::State<'_, Analysis>) {
    if let Ok(mut slot) = state.0.lock() {
        if let Some(job) = slot.take_if(|j| j.id == id) {
            job.stop.store(true, Ordering::Release);
            tauri::async_runtime::spawn_blocking(move || drop(job));
        }
    }
}
#[tauri::command]
pub async fn concert_scan(
    id: String,
    start: u64,
    state: tauri::State<'_, Analysis>,
) -> Result<Vec<Value>, AppError> {
    let job = state.get(&id)?;
    tauri::async_runtime::spawn_blocking(move || job.scan(start))
        .await
        .map_err(|_| stale())?
}
#[tauri::command]
pub async fn concert_identify(
    id: String,
    start: u64,
    end: u64,
    state: tauri::State<'_, Analysis>,
    runtime: tauri::State<'_, Arc<Runtime>>,
) -> Result<Option<Value>, AppError> {
    let job = state.get(&id)?;
    let service = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if job.audio.is_some() {
            job.identify(start, end, &service)
        } else {
            job.listen(start, end, &service)
        }
    })
    .await
    .map_err(|_| stale())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a local test video, installed models and explicit network opt-in for identification"]
    fn concert_local_audio() {
        let path = |k| PathBuf::from(std::env::var_os(k).unwrap());
        let root = path("CONCERT_RESOURCES");
        let audio = Audio {
            video: path("CONCERT_VIDEO"),
            track: 1,
            mpv: root.join("mpv/mpv.exe"),
        };
        let duration = std::env::var("CONCERT_SECONDS").unwrap().parse().unwrap();
        let job = Job::new(
            String::new(),
            String::new(),
            path("CONCERT_MODELS"),
            root.join("whisper"),
            Some(audio),
            duration,
        )
        .unwrap();
        println!("models {}", job.models.len());
        if let Ok(ranges) = std::env::var("CONCERT_ONLINE_RANGES") {
            let service = Runtime::new(root.join("netease-runtime"), path("CONCERT_CACHE"));
            for [start, end] in serde_json::from_str::<Vec<[u64; 2]>>(&ranges).unwrap() {
                let mut hit = job.identify(start, end, &service).unwrap();
                if let Some(fields) = hit.as_mut().and_then(Value::as_object_mut) {
                    fields.remove("samples");
                }
                println!("hit {start} {}", json!(hit));
            }
            service.shutdown();
        } else {
            let mut frames = vec![];
            for start in (0..duration).step_by(120) {
                frames.extend(job.scan(start).unwrap());
            }
            assert!(!frames.is_empty());
            println!("features {}", json!(frames));
        }
        job.stop.store(true, Ordering::Release);
        assert!(job.scan(0).is_err());
    }
}
