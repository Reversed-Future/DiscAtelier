use super::error;
#[cfg(test)]
use super::timing::parse;
use super::{resident::Resident, timing::Cue};
use discatelier_contracts::AppError;
use std::os::windows::process::CommandExt;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

pub const WINDOW: u64 = 12;
fn run(
    cmd: &mut Command,
    stop: &AtomicBool,
    timeout: u64,
    message: &str,
) -> Result<Vec<u8>, AppError> {
    if stop.load(Ordering::Acquire) {
        return Err(error("字幕任务已切换。"));
    }
    let mut child = cmd
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| error(message))?;
    // Drain while the decoder is running. Limit even malformed inputs and
    // discard the trailing codec packet beyond the requested media interval.
    let stdout = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut pcm = Vec::new();
        stdout.take((WINDOW + 2) * 32000).read_to_end(&mut pcm)?;
        pcm.truncate(WINDOW as usize * 32000);
        Ok::<_, std::io::Error>(pcm)
    });
    let begin = Instant::now();
    loop {
        if stop.load(Ordering::Acquire) || begin.elapsed() > Duration::from_secs(timeout) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error(if stop.load(Ordering::Acquire) {
                "字幕任务已切换。"
            } else {
                "视频音轨解码超时，请检查文件和磁盘读取速度。"
            }));
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    reader
                        .join()
                        .ok()
                        .and_then(Result::ok)
                        .ok_or_else(|| error(message))
                } else {
                    Err(error(message))
                }
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error(message));
            }
        }
    }
}
pub struct Engine {
    pub resident: Resident,
    pub detector: Option<super::resident::Detector>,
    pub mpv: std::path::PathBuf,
    pub whisper: std::path::PathBuf,
    pub model: std::path::PathBuf,
    pub language: String,
}
impl Engine {
    pub fn recognize(
        &self,
        video: &Path,
        track: usize,
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Vec<Cue>, AppError> {
        let mut decode = Command::new(&self.mpv);
        decode
            .args([
                "--no-config",
                "--load-scripts=no",
                "--no-video",
                "--no-sub",
                "--hr-seek=yes",
                "--audio-file-auto=no",
                "--no-terminal",
                "--audio-channels=mono",
                "--audio-samplerate=16000",
                "--audio-format=s16",
                "--o=-",
                "--of=s16le",
                "--oac=pcm_s16le",
            ])
            .arg(format!("--aid={track}"))
            .arg(format!("--start={start}"))
            .arg(format!("--length={WINDOW}"))
            .arg("--")
            .arg(video);
        let begin = Instant::now();
        let mut data = run(&mut decode, stop, 30, "无法读取当前视频音轨。");
        if data.is_err() && !stop.load(Ordering::Acquire) {
            crate::logging::write("warn", "whisper", "音轨解码失败，重试当前片段", None);
            data = run(&mut decode, stop, 30, "无法读取当前视频音轨。");
        }
        let data = data?;
        crate::logging::write(
            "info",
            "whisper",
            &format!(
                "decode={}ms start={start}s pcm={}ms",
                begin.elapsed().as_millis(),
                data.len() / 32
            ),
            None,
        );
        self.transcribe(&data, start, stop)
    }
    pub fn recognize_live(&self, samples: &[i16], stop: &AtomicBool) -> Result<Vec<Cue>, AppError> {
        let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        self.transcribe(&data, 0, stop)
    }
    fn transcribe(&self, data: &[u8], start: u64, stop: &AtomicBool) -> Result<Vec<Cue>, AppError> {
        if data.len() > (WINDOW as usize + 2) * 32000 || data.len() % 2 != 0 {
            return Err(error("音频片段长度异常。"));
        }
        let Some(first) = data
            .chunks_exact(2)
            .position(|p| i16::from_le_bytes([p[0], p[1]]).unsigned_abs() >= 8)
        else {
            return Ok(vec![]);
        };
        let offset = (first / 16).saturating_sub(20) as u32;
        let dir = self
            .whisper
            .parent()
            .ok_or_else(|| error("无法定位识别组件。"))?;
        if let Some(detector) = &self.detector {
            if !detector.has_voice(dir, data, stop)? {
                return Ok(vec![]);
            }
        }
        let mut rows = self
            .resident
            .recognize(dir, &self.model, &self.language, data, offset, start, stop)?
            .cues;
        if let Some(cue) = rows.first_mut() {
            align_onset(data, first, start, cue);
        }
        Ok(rows)
    }
}

// Whisper can snap the first segment to a window edge or the first small
// transient. Only adjust after clear digital silence with nearby speech energy.
fn align_onset(data: &[u8], first: usize, start: u64, cue: &mut Cue) {
    if first < 4800 {
        return;
    }
    let frames: Vec<f64> = data[first * 2..]
        .chunks_exact(640)
        .take(25)
        .map(|frame| {
            let power = frame
                .chunks_exact(2)
                .map(|p| f64::from(i16::from_le_bytes([p[0], p[1]])).powi(2))
                .sum::<f64>();
            (power / 320.).sqrt()
        })
        .collect();
    let peak = frames.iter().copied().fold(0., f64::max);
    if peak < 150. {
        return;
    }
    let threshold = (peak * 0.08).clamp(100., 800.);
    let Some(i) = frames
        .windows(2)
        .position(|w| w.iter().all(|v| *v >= threshold))
    else {
        return;
    };
    let onset = start as f64 + first as f64 / 16000. + i as f64 * 0.02;
    if (onset - cue.start).abs() > 0.55 || onset >= cue.end - 0.1 {
        return;
    }
    cue.start = onset;
    for (index, mark) in cue.marks.iter_mut().enumerate() {
        mark.start = if index == 0 {
            onset
        } else {
            mark.start.max(onset)
        };
        mark.end = mark.end.max(mark.start);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the bundled runtime, a real Whisper model and a two-track speech/silence fixture"]
    fn real_speech_seek_and_silent_track() {
        let file = |name| std::path::PathBuf::from(std::env::var_os(name).expect(name));
        let engine = Engine {
            resident: Resident::default(),
            detector: None,
            mpv: file("SUBTITLE_TEST_MPV"),
            whisper: file("SUBTITLE_TEST_CLI"),
            model: file("SUBTITLE_TEST_MODEL"),
            language: "en".into(),
        };
        let movie = file("SUBTITLE_TEST_VIDEO");
        let stop = AtomicBool::new(false);
        let first = engine.recognize(&movie, 1, 0, &stop).unwrap();
        assert!(first
            .iter()
            .any(|cue| cue.text.to_lowercase().contains("country")));
        let seek = engine.recognize(&movie, 1, 24, &stop).unwrap();
        assert!(!seek.is_empty() && seek.iter().all(|cue| cue.start >= 24. && cue.end <= 36.));
        assert!(engine.recognize(&movie, 2, 24, &stop).unwrap().is_empty());
        stop.store(true, Ordering::Release);
        assert!(engine.recognize(&movie, 1, 0, &stop).is_err());
    }
    #[test]
    #[ignore = "requires the 48-second timed dialogue fixture and a local model"]
    fn timed_speech_windows() {
        let file = |name| std::path::PathBuf::from(std::env::var_os(name).expect(name));
        let movie = file("SUBTITLE_TEST_VIDEO");
        let engine = Engine {
            resident: Resident::default(),
            detector: None,
            mpv: file("SUBTITLE_TEST_MPV"),
            whisper: file("SUBTITLE_TEST_CLI"),
            model: file("SUBTITLE_TEST_MODEL"),
            language: "en".into(),
        };
        for (start, onset) in [(0, 1.32), (12, 14.), (24, 27.), (36, 37.5)] {
            let now = Instant::now();
            let rows = engine
                .recognize(&movie, 1, start, &AtomicBool::new(false))
                .unwrap();
            let first = &rows[0];
            println!(
                "block={start} elapsed={:?} voice={onset} first={} mark={:?}",
                now.elapsed(),
                first.start,
                first.marks.first().map(|m| m.start)
            );
            assert!((first.start - onset).abs() < 0.15);
            assert!(rows
                .iter()
                .all(|c| c.start >= start as f64 && c.end <= (start + WINDOW) as f64));
        }
    }
    #[test]
    fn segment_times_are_absolute_and_empty_audio_is_not_a_caption() {
        let cues=parse(br#"{"transcription":[{"offsets":{"from":500,"to":1500},"text":" Hello "},{"offsets":{"from":1600,"to":1800},"text":"[BLANK_AUDIO]"},{"offsets":{"from":2000,"to":2000},"text":"empty"}]}"#,24,12.).unwrap();
        assert_eq!(cues.len(), 1);
        assert_eq!(
            (cues[0].start, cues[0].end, cues[0].text.as_str()),
            (24.5, 25.5, "Hello")
        );
    }
}
