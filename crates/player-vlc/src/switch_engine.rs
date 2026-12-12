//! Replace the decoder while retaining the session, history row and native video surface.
use crate::{ffi, VlcSession};
use discatelier_contracts::{AppError, PlaybackPhase};
use std::{
    path::Path,
    sync::atomic::Ordering,
    thread,
    time::{Duration, Instant},
};

impl VlcSession {
    pub fn local_engine(&self) -> Option<&Path> {
        self.local.as_ref().map(|(start, _)| start.path.as_path())
    }

    pub fn switch_local_engine(&mut self, id: &str, path: &Path) -> Result<(), AppError> {
        let (mut start, checkpoint) = self
            .local
            .clone()
            .ok_or_else(|| ffi::error("仅支持本地视频。"))?;
        let mut prior = self.snapshot()?;
        if prior.session_id != id
            || !matches!(prior.phase, PlaybackPhase::Playing | PlaybackPhase::Paused)
            || !prior.seekable
            || prior.seeking
        {
            return Err(ffi::error("请等视频可以定位后再切换。"));
        }
        if !prior
            .source
            .playlist
            .strip_prefix("local:")
            .is_some_and(|p| Path::new(p).is_file())
        {
            return Err(ffi::error("本地视频已移走，无法切换。"));
        }
        let old = start.path.clone();
        start.path = path.to_owned();
        start.seconds = prior.position_seconds.max(0.001);
        prior.phase = PlaybackPhase::Loading;
        prior.error = None;
        self.cancelled.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
        *self = Self::spawn(start.clone(), prior.clone(), checkpoint.clone(), true)?;
        let began = Instant::now();
        loop {
            let next = self.snapshot()?;
            if matches!(next.phase, PlaybackPhase::Playing | PlaybackPhase::Paused) {
                return Ok(());
            }
            if !next.phase.active() || began.elapsed() > Duration::from_secs(12) {
                self.cancelled.store(true, Ordering::Release);
                if let Some(worker) = self.worker.take() {
                    let _ = worker.join();
                }
                start.path = old;
                *self = Self::spawn(start, prior, checkpoint, true)?;
                return Err(ffi::error("内置 VLC 启动失败，已尝试用原播放器续播。"));
            }
            thread::sleep(Duration::from_millis(30));
        }
    }
}
