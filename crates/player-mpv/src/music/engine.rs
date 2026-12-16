use super::{output::Server, *};
use crate::{protocol::PlaybackState, worker::command};
use serde_json::{json, Value};
use std::{collections::VecDeque, time::Instant};

pub(super) struct Engine {
    state: PlaybackState,
    shared: Arc<Mutex<PlaybackSnapshot>>,
    cancel: Arc<AtomicBool>,
    checkpoint: Checkpoint,
    events: VecDeque<Value>,
    entry: Option<i64>,
    next: Option<(i64, PlaybackSource)>,
    saved: Instant,
    waiting: Option<Instant>,
}
fn state(snapshot: PlaybackSnapshot) -> PlaybackState {
    PlaybackState {
        snapshot,
        progress: Default::default(),
        loaded: false,
        core_idle: true,
    }
}
fn equalizer(control: &PlaybackControl) -> Result<String, AppError> {
    let PlaybackControl::Equalizer {
        enabled,
        preamp,
        bands,
    } = control
    else {
        return Err(error("音效参数无效。"));
    };
    if !enabled {
        return Ok(String::new());
    }
    if bands.len() != 10
        || bands
            .iter()
            .chain([preamp])
            .any(|n| !(-20.0..=20.0).contains(n))
    {
        return Err(error("均衡器增益无效。"));
    }
    let mut chain = format!("lavfi=[volume={preamp}dB");
    for (f, g) in [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000]
        .into_iter()
        .zip(bands)
    {
        if *g != 0.0 {
            chain.push_str(&format!(",equalizer=f={f}:t=o:w=1:g={g}"));
        }
    }
    Ok(chain + "]")
}

impl Engine {
    pub fn new(
        snapshot: PlaybackSnapshot,
        shared: Arc<Mutex<PlaybackSnapshot>>,
        cancel: Arc<AtomicBool>,
        checkpoint: Checkpoint,
    ) -> Self {
        Self {
            state: state(snapshot),
            shared,
            cancel,
            checkpoint,
            events: Default::default(),
            entry: None,
            next: None,
            saved: Instant::now(),
            waiting: None,
        }
    }
    fn publish(&mut self, save: bool) {
        let s = &mut self.state.snapshot;
        s.updated_at = chrono::Utc::now().to_rfc3339();
        if save || self.saved.elapsed() >= Duration::from_secs(5) {
            if let Err(e) = (self.checkpoint)(s) {
                s.error = Some(e.message);
            }
            self.saved = Instant::now();
        }
        if let Ok(mut shared) = self.shared.lock() {
            *shared = s.clone();
        }
    }
    pub fn finish(&mut self, result: Result<(), AppError>) {
        let s = &mut self.state.snapshot;
        if let Err(e) = result {
            s.phase = PlaybackPhase::Failed;
            s.error = Some(e.message);
        } else if s.phase.active() {
            s.phase = PlaybackPhase::Stopped;
        }
        self.publish(true);
    }
    fn change(&mut self, source: PlaybackSource, position: f64) {
        let old = &self.state.snapshot;
        let mut next = initial_snapshot(source, position);
        next.volume = old.volume;
        next.paused = old.paused;
        next.rate = old.rate;
        self.state = state(next);
        self.waiting = Some(Instant::now());
        self.publish(true);
    }
    async fn load(
        &mut self,
        server: &mut Server,
        location: &str,
        position: Option<f64>,
    ) -> Result<i64, AppError> {
        let cmd = match position {
            Some(at) => json!(["loadfile",location,"replace",-1,{"start":at.to_string()}]),
            None => json!(["loadfile", location, "append"]),
        };
        server.rpc(cmd, &mut self.events).await?["playlist_entry_id"]
            .as_i64()
            .ok_or_else(|| error("无法确认音乐队列条目。"))
    }
    // Observers live for the whole MPV process, but each track starts with a
    // fresh snapshot. Equal durations and unchanged seekability are not re-sent.
    async fn refresh_seek_info(&mut self, server: &mut Server) {
        for name in ["seekable", "duration"] {
            let result = server
                .rpc(json!(["get_property", name]), &mut self.events)
                .await;
            // RPC can read ahead across a track boundary. Never apply a reply
            // from a later track to this one, or vice versa.
            if self.events.iter().any(|e| e["event"] == "end-file") {
                return;
            }
            // Preserve wire order with any property changes read by rpc.
            // Unknown duration (e.g. a live stream) must not stop playback.
            if let Ok(data) = result {
                self.events.push_back(json!({
                    "event": "property-change", "name": name, "data": data
                }));
            }
        }
    }
    async fn act(&mut self, server: &mut Server, action: Action) -> Result<(), AppError> {
        match action {
            Action::Control(PlaybackControl::Stop) => {
                self.state.snapshot.phase = PlaybackPhase::Stopping;
                self.cancel.store(true, Ordering::Release);
            }
            Action::Control(control) => {
                let cmd = match &control {
                    PlaybackControl::Equalizer { .. } => {
                        json!(["set_property", "af", equalizer(&control)?])
                    }
                    PlaybackControl::Volume { volume } if *volume <= 100 => {
                        json!(["set_property", "volume", volume])
                    }
                    _ => command(&mut self.state, &control)?,
                };
                server.rpc(cmd, &mut self.events).await?;
                match control {
                    PlaybackControl::Volume { volume } => self.state.snapshot.volume = volume,
                    PlaybackControl::Pause { paused } => self.state.snapshot.paused = paused,
                    _ => {}
                }
            }
            Action::Next(track) => {
                if track.is_none() || self.next.is_some() {
                    server
                        .rpc(json!(["playlist-clear"]), &mut self.events)
                        .await?;
                    self.next = None;
                }
                if let Some(track) = track {
                    let id = self.load(server, &track.location, None).await?;
                    self.next = Some((id, track.source));
                }
            }
            Action::Switch(track) => {
                let pos = self.state.snapshot.position_seconds;
                let id = self.load(server, &track.location, Some(pos)).await?;
                self.next = None;
                self.entry = Some(id);
                self.state.snapshot.phase = PlaybackPhase::Stopped;
                self.publish(true);
                self.change(track.source, pos);
            }
        }
        self.publish(false);
        Ok(())
    }
    pub async fn run(
        &mut self,
        exe: PathBuf,
        output: Output,
        location: String,
        eq: PlaybackControl,
        rx: mpsc::Receiver<Request>,
    ) -> Result<(), AppError> {
        let mut server = Server::open(
            &exe,
            Some((&output, self.state.snapshot.volume, &equalizer(&eq)?)),
        )
        .await?;
        if output.device != "auto"
            && !server
                .devices()
                .await?
                .iter()
                .any(|d| d.name == output.device)
        {
            return Err(error("所选音频设备已断开，请重新选择。"));
        }
        for (i, name) in [
            "time-pos",
            "duration",
            "pause",
            "core-idle",
            "seeking",
            "seekable",
        ]
        .iter()
        .enumerate()
        {
            server
                .ipc
                .ordered(i as u64 + 1, json!(["observe_property", i + 1, name]))
                .await?;
        }
        if self.cancel.load(Ordering::Acquire) {
            return Ok(());
        }
        self.entry = Some(
            self.load(
                &mut server,
                &location,
                Some(self.state.snapshot.position_seconds),
            )
            .await?,
        );
        self.waiting = Some(Instant::now());
        let start = Instant::now();
        let mut draining = false;
        loop {
            if self.cancel.load(Ordering::Acquire) {
                return Ok(());
            }
            if !matches!(server.child.try_wait(), Ok(None)) {
                return Err(error("音频输出进程意外退出。"));
            }
            if self
                .waiting
                .is_some_and(|t| t.elapsed() > Duration::from_secs(30))
            {
                return Err(error("音乐载入超时，请检查网络或输出设备。"));
            }
            if self.events.is_empty() {
                if let Ok(request) = rx.try_recv() {
                    let result = if request.session != self.state.snapshot.session_id || draining {
                        Err(error("曲目已切换。"))
                    } else {
                        self.act(&mut server, request.action).await
                    };
                    let _ = request.reply.send(result);
                    continue;
                }
            }
            let value = if let Some(v) = self.events.pop_front() {
                v
            } else if let Some(v) = server.ipc.next().await? {
                v
            } else {
                continue;
            };
            let event = value["event"].as_str().unwrap_or_default();
            if event == "start-file" {
                let id = value["playlist_entry_id"].as_i64();
                if draining {
                    let (_, source) = self
                        .next
                        .take()
                        .filter(|(next, _)| Some(*next) == id)
                        .ok_or_else(|| error("播放队列发生变化。"))?;
                    self.change(source, 0.);
                    draining = false;
                } else if id != self.entry {
                    return Err(error("播放条目与预期不符。"));
                }
                self.entry = None;
                continue;
            }
            if self.entry.is_some() {
                continue;
            }
            if draining {
                if event == "idle" {
                    return Ok(());
                }
                continue;
            }
            if event == "end-file" && value["reason"] == "error" {
                return Err(error(if output.exclusive {
                    "独占播放失败，请检查设备占用、支持的格式和音源，或改用共享模式。"
                } else {
                    "音乐播放失败，请检查音源和输出设备。"
                }));
            }
            let old = self.state.snapshot.phase.clone();
            self.state.event(&value, start.elapsed().as_secs_f64());
            if event == "file-loaded" {
                self.waiting = None;
                self.refresh_seek_info(&mut server).await;
            }
            if event == "end-file" {
                // EOF can arrive while WASAPI still has queued samples. Never publish
                // an ended snapshot between two preloaded songs or truncate the tail.
                (self.checkpoint)(&self.state.snapshot)?;
                draining = true;
                self.waiting = Some(Instant::now());
                continue;
            }
            self.publish(old != self.state.snapshot.phase);
        }
    }
}
