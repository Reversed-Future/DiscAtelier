//! Audio-only sessions. Keep a single WASAPI output open across playlist entries.
mod engine;
mod output;
use crate::{session::initial_snapshot, Checkpoint};
use discatelier_contracts::{
    AppError, PlaybackControl, PlaybackPhase, PlaybackSnapshot, PlaybackSource,
};
pub use output::{devices, Device, Gain, Output};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};

pub struct Track {
    pub source: PlaybackSource,
    pub location: String,
}

type Reply = mpsc::Sender<Result<(), AppError>>;
enum Action {
    Control(PlaybackControl),
    Next(Option<Track>),
    Switch(Track),
}
struct Request {
    session: String,
    action: Action,
    reply: Reply,
}

pub struct MusicSession {
    state: Arc<Mutex<PlaybackSnapshot>>,
    sender: mpsc::SyncSender<Request>,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
    gapless: bool,
    generation: u64,
    last_intent: u64,
}

fn error(message: &str) -> AppError {
    AppError::new("player", message)
}

impl MusicSession {
    pub fn start(
        exe: PathBuf,
        output: Output,
        track: Track,
        seconds: f64,
        volume: u16,
        eq: PlaybackControl,
        checkpoint: Checkpoint,
    ) -> Result<Self, AppError> {
        output.validate()?;
        if !seconds.is_finite() || !(0.0..=604800.).contains(&seconds) || volume > 100 {
            return Err(error("无效的播放位置或音量。"));
        }
        let mut initial = initial_snapshot(track.source, seconds);
        initial.volume = volume;
        checkpoint(&initial)?;
        let state = Arc::new(Mutex::new(initial.clone()));
        let stop = Arc::new(AtomicBool::new(false));
        let (sender, receiver) = mpsc::sync_channel(12);
        let gapless = output.gapless;
        let mut engine = engine::Engine::new(initial, state.clone(), stop.clone(), checkpoint);
        let worker = thread::spawn(move || {
            let result = output::runtime()
                .and_then(|rt| rt.block_on(engine.run(exe, output, track.location, eq, receiver)));
            engine.finish(result);
        });
        Ok(Self {
            state,
            stop,
            sender,
            worker: Some(worker),
            gapless,
            generation: 0,
            last_intent: 0,
        })
    }
    pub fn snapshot(&self) -> Result<PlaybackSnapshot, AppError> {
        self.state
            .lock()
            .map(|s| s.clone())
            .map_err(|_| error("无法读取音频状态。"))
    }
    fn send(&self, id: &str, action: Action) -> Result<(), AppError> {
        let (reply, rx) = mpsc::channel();
        self.sender
            .try_send(Request {
                session: id.into(),
                action,
                reply,
            })
            .map_err(|_| error("音乐播放器不可用。"))?;
        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|_| error("音乐播放器响应超时。"))?
    }
    pub fn control(&self, id: &str, control: PlaybackControl) -> Result<(), AppError> {
        self.send(id, Action::Control(control))
    }
    pub fn switch(&mut self, id: &str, track: Track) -> Result<PlaybackSnapshot, AppError> {
        self.generation += 1;
        self.send(id, Action::Switch(track))?;
        self.snapshot()
    }
    // Invalidate previous network work before resolving another stream.
    pub fn reset_next(&mut self, id: &str, intent: u64) -> Result<Option<u64>, AppError> {
        if !self.gapless || intent <= self.last_intent || self.snapshot()?.session_id != id {
            return Ok(None);
        }
        self.last_intent = intent;
        self.generation += 1;
        self.send(id, Action::Next(None))?;
        Ok(Some(self.generation))
    }
    pub fn prepare(&self, id: &str, generation: u64, track: Track) -> Result<(), AppError> {
        if generation == self.generation && self.snapshot()?.session_id == id {
            self.send(id, Action::Next(Some(track)))?;
        }
        Ok(())
    }
}
impl Drop for MusicSession {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests;
