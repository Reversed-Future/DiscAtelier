//! One serialized worker per recognition session. Closing a session frees its
//! model and GPU buffers. A failed GPU request retries the same PCM on CPU.
use super::{
    catalog::Backend,
    error,
    timing::{parse, Cue},
};
use discatelier_contracts::AppError;
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver},
        Mutex,
    },
    time::{Duration, Instant},
};

struct Worker {
    child: Child,
    output: Receiver<Vec<u8>>,
    gpu: bool,
    device: String,
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Worker {
    fn line(&mut self, stop: &AtomicBool) -> Result<Vec<u8>, String> {
        let start = Instant::now();
        while !stop.load(Ordering::Acquire) {
            match self.output.recv_timeout(Duration::from_millis(40)) {
                Ok(line) => return Ok(line),
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(format!(
                        "进程退出 {:?}",
                        self.child.try_wait().ok().flatten().and_then(|s| s.code())
                    ))
                }
                _ if start.elapsed().as_secs() >= 120 => return Err("响应超时".into()),
                _ => {}
            }
        }
        Err("任务取消".into())
    }
    fn spawn(
        dir: &Path,
        exe: &str,
        model: &Path,
        language: &str,
        mode: &str,
        stop: &AtomicBool,
    ) -> Result<Self, String> {
        let gpu = matches!(mode, "gpu" | "anime-gpu");
        let mut child = Command::new(dir.join(exe))
            .arg(model)
            .arg(language)
            .arg(mode)
            .current_dir(dir)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        let (send, output) = mpsc::sync_channel(1);
        std::thread::spawn(move || loop {
            let mut line = Vec::new();
            if reader
                .by_ref()
                .take(4 * 1024 * 1024)
                .read_until(b'\n', &mut line)
                .is_err()
                || !line.ends_with(b"\n")
                || send.send(line).is_err()
            {
                break;
            }
        });
        let mut w = Self {
            child,
            output,
            gpu,
            device: String::new(),
        };
        w.device = String::from_utf8_lossy(&w.line(stop)?).trim().to_owned();
        if (gpu && !w.device.starts_with("Vulkan"))
            || (matches!(mode, "cpu" | "anime-cpu") && w.device != "CPU")
            || (mode == "vad" && w.device != "Silero")
        {
            return Err("设备初始化失败".into());
        }
        Ok(w)
    }
    fn request(&mut self, pcm: &[u8], offset: u32, stop: &AtomicBool) -> Result<Vec<u8>, String> {
        let input = self.child.stdin.as_mut().unwrap();
        input
            .write_all(&((pcm.len() / 2) as u32).to_le_bytes())
            .and_then(|_| input.write_all(&offset.to_le_bytes()))
            .and_then(|_| input.write_all(pcm))
            .map_err(|e| e.to_string())?;
        self.line(stop)
    }
}

#[derive(Default)]
enum Detection {
    #[default]
    Idle,
    Running(Worker),
    Bypass,
}

#[derive(Default)]
pub struct Detector(Mutex<Detection>);
impl Detector {
    // None skips recognition. An empty frame list keeps the original Whisper
    // timings on older workers or when detection is unavailable.
    pub fn analyze(
        &self,
        dir: &Path,
        pcm: &[u8],
        stop: &AtomicBool,
    ) -> Result<Option<Vec<u8>>, AppError> {
        let mut state = self.0.lock().map_err(|_| error("人声检测进程不可用。"))?;
        if stop.load(Ordering::Acquire) {
            return Err(error("字幕任务已切换。"));
        }
        if matches!(*state, Detection::Bypass) {
            return Ok(Some(Vec::new()));
        }
        let begin = Instant::now();
        let result = (|| -> Result<Option<Vec<u8>>, String> {
            if matches!(*state, Detection::Idle) {
                *state = Detection::Running(Worker::spawn(
                    dir,
                    "atelier-speech-cpu.exe",
                    &dir.join("ggml-silero-v5.1.2.bin"),
                    "",
                    "vad",
                    stop,
                )?);
            }
            let Detection::Running(worker) = &mut *state else {
                return Ok(Some(Vec::new()));
            };
            match worker.request(pcm, 0, stop)?.as_slice() {
                b"speech\n" => Ok(Some(Vec::new())),
                b"quiet\n" => Ok(None),
                bytes if bytes.starts_with(b"speech:") => {
                    let flags = &bytes[7..bytes.len() - 1];
                    if flags.len() != pcm.len().div_ceil(1024)
                        || !flags.iter().all(|v| matches!(v, b'0' | b'1'))
                    {
                        return Err("人声检测时间轴异常".into());
                    }
                    Ok(Some(flags.to_vec()))
                }
                _ => Err("人声检测响应异常".into()),
            }
        })();
        if stop.load(Ordering::Acquire) {
            *state = Detection::Idle;
            return Err(error("字幕任务已切换。"));
        }
        match result {
            Ok(voice) => {
                crate::logging::write(
                    "info",
                    "whisper",
                    &format!(
                        "Silero CPU voice={} elapsed={}ms",
                        voice.is_some(),
                        begin.elapsed().as_millis()
                    ),
                    None,
                );
                Ok(voice)
            }
            Err(reason) => {
                *state = Detection::Bypass;
                crate::logging::write(
                    "warn",
                    "whisper",
                    "人声检测不可用，本次听译继续识别所有片段",
                    Some(&reason),
                );
                Ok(Some(Vec::new()))
            }
        }
    }
}

#[derive(Default)]
pub struct Resident {
    backend: Backend,
    slot: Mutex<Option<Session>>,
}
enum Session {
    Whisper(Worker),
    Qwen {
        worker: super::qwen::Session,
        gpu: bool,
    },
}
impl Session {
    fn launch(
        backend: Backend,
        dir: &Path,
        model: &Path,
        lang: &str,
        gpu: bool,
        stop: &AtomicBool,
    ) -> Result<Self, String> {
        if backend == Backend::Qwen {
            return super::qwen::Session::launch(model, lang, gpu, stop)
                .map(|worker| Self::Qwen { worker, gpu });
        }
        let exe = if gpu {
            "atelier-speech-vulkan.exe"
        } else {
            "atelier-speech-cpu.exe"
        };
        let mode = match (backend, gpu) {
            (Backend::Anime, true) => "anime-gpu",
            (Backend::Anime, false) => "anime-cpu",
            (_, true) => "gpu",
            (_, false) => "cpu",
        };
        Worker::spawn(
            dir,
            exe,
            model,
            if backend == Backend::Anime {
                "ja"
            } else {
                lang
            },
            mode,
            stop,
        )
        .map(Self::Whisper)
    }
    fn gpu(&self) -> bool {
        match self {
            Self::Whisper(w) => w.gpu,
            Self::Qwen { gpu, .. } => *gpu,
        }
    }
    fn device(&self) -> &str {
        match self {
            Self::Whisper(w) => &w.device,
            Self::Qwen { gpu: true, .. } => "Vulkan · Qwen3-ASR",
            Self::Qwen { .. } => "CPU · Qwen3-ASR",
        }
    }
    fn recognize(
        &mut self,
        pcm: &[u8],
        offset: u32,
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Vec<Cue>, String> {
        match self {
            Self::Whisper(w) => parse(
                &w.request(pcm, offset, stop)?,
                start,
                pcm.len() as f64 / 32000.,
            )
            .map_err(|e| e.message),
            Self::Qwen { worker, .. } => worker.recognize(pcm, offset, start, stop),
        }
    }
}
pub struct Measurement {
    pub device: String,
    pub load_ms: u64,
    pub infer_ms: u64,
    pub cues: Vec<Cue>,
}
impl Resident {
    pub(super) fn new(backend: Backend) -> Self {
        Self {
            backend,
            slot: Mutex::default(),
        }
    }
    pub(super) fn backend(&self) -> Backend {
        self.backend
    }

    pub fn preload(&self, dir: &Path, model: &Path, language: &str, stop: &AtomicBool) {
        let Ok(mut slot) = self.slot.lock() else {
            return;
        };
        if slot.is_some() || stop.load(Ordering::Acquire) {
            return;
        }
        let begin = Instant::now();
        for gpu in [true, false] {
            if stop.load(Ordering::Acquire) {
                return;
            }
            if let Ok(worker) = Session::launch(self.backend, dir, model, language, gpu, stop) {
                crate::logging::write(
                    "info",
                    "whisper",
                    &format!(
                        "光盘听译预热 {} load={}ms",
                        worker.device(),
                        begin.elapsed().as_millis()
                    ),
                    None,
                );
                *slot = Some(worker);
                return;
            }
        }
        // Normal recognition reports the concrete error if startup still fails.
    }

    pub fn recognize(
        &self,
        dir: &Path,
        model: &Path,
        language: &str,
        pcm: &[u8],
        offset: u32,
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Measurement, AppError> {
        let mut slot = self.slot.lock().map_err(|_| error("识别进程不可用。"))?;
        let mut gpu = slot.as_ref().is_none_or(|w| w.gpu());
        let launch = Instant::now();
        let cold = slot.is_none();
        loop {
            if stop.load(Ordering::Acquire) {
                return Err(error("字幕任务已切换。"));
            }
            let result = (|| -> Result<_, String> {
                if slot.is_none() {
                    *slot = Some(Session::launch(
                        self.backend,
                        dir,
                        model,
                        language,
                        gpu,
                        stop,
                    )?)
                }
                let worker = slot.as_mut().unwrap();
                let load_ms = launch.elapsed().as_millis() as u64;
                let infer = Instant::now();
                let cues = worker.recognize(pcm, offset, start, stop)?;
                let infer_ms = infer.elapsed().as_millis() as u64;
                let device = worker.device().to_owned();
                crate::logging::write("info","whisper",&format!(
                    "{device} cold={cold} load={load_ms}ms inference={infer_ms}ms start={start}s cues={}",cues.len()),None);
                Ok(Measurement {
                    device,
                    load_ms,
                    infer_ms,
                    cues,
                })
            })();
            match result {
                Ok(value) => return Ok(value),
                Err(reason) => {
                    *slot = None;
                    if stop.load(Ordering::Acquire) {
                        return Err(error("字幕任务已切换。"));
                    }
                    if !gpu {
                        return Err(error(format!("CPU 识别失败，{reason}。")));
                    }
                    crate::logging::write(
                        "warn",
                        "whisper",
                        "Vulkan 不可用，切换 CPU",
                        Some(&reason),
                    );
                    gpu = false;
                }
            }
        }
    }
}

#[cfg(test)]
mod vad_tests {
    use super::*;
    #[test]
    fn unavailable_detector_allows_speech_and_respects_cancellation() {
        let detector = Detector::default();
        let stop = AtomicBool::new(false);
        assert!(detector
            .analyze(Path::new("missing-silero-runtime"), &[1, 0], &stop)
            .unwrap()
            .is_some());
        assert!(matches!(*detector.0.lock().unwrap(), Detection::Bypass));
        stop.store(true, Ordering::Release);
        assert!(detector.analyze(Path::new(""), &[1, 0], &stop).is_err());
    }

    #[test]
    #[ignore = "requires bundled Silero CPU worker and benchmark speech"]
    fn real_voice_detection() {
        let dir = std::path::PathBuf::from(std::env::var_os("SUBTITLE_WORKERS").unwrap());
        let detector = Detector::default();
        let stop = AtomicBool::new(false);
        let speech = std::fs::read(dir.join("benchmark.pcm")).unwrap();
        let soft: Vec<u8> = speech
            .chunks_exact(2)
            .flat_map(|v| (i16::from_le_bytes([v[0], v[1]]) / 32).to_le_bytes())
            .collect();
        let mut seed = 1u32;
        let noise: Vec<u8> = (0..192000)
            .flat_map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                ((seed >> 16) as i16 / 64).to_le_bytes()
            })
            .collect();
        for (pcm, expected) in [
            (&noise, false),
            (&speech, true),
            (&soft, true),
            (&noise, false),
            (&speech, true),
        ] {
            assert_eq!(
                detector.analyze(&dir, pcm, &stop).unwrap().is_some(),
                expected
            );
        }
    }
}
