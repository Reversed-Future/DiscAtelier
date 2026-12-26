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

// A seek alone starts raw PCM on a packet boundary, which can be later than
// the requested time. Trim while source PTS still exist and resample relative
// to the window origin, including silence if this track starts late. Restore
// media time for mpv's seek gate before the raw muxer discards timestamps.
#[derive(Clone, Copy)]
pub(super) enum Mix {
    Dialogue,
    Concert,
}
fn audio_window(start: u64, length: u64, mix: Mix) -> Result<(u64, String), AppError> {
    let end = start
        .checked_add(length)
        .ok_or_else(|| error("字幕片段时间无效。"))?;
    let seek = start.saturating_sub(1);
    // Downmix inside the resampler for singing. A separate output conversion
    // can apply gain and clip peaks on loud, stereo live recordings.
    let output = match mix {
        Mix::Dialogue => "",
        Mix::Concert => ":ochl=mono:osf=s16",
    };
    let filter = format!(
        "--af=lavfi=[atrim=start={start}:end={end},asetpts=PTS-{start}/TB,\
         aresample=16000:async=1:first_pts=0{output},asetpts=PTS+{start}/TB]"
    );
    Ok((seek, filter))
}

fn run(
    cmd: &mut Command,
    stop: &AtomicBool,
    length: u64,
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
        stdout.take((length + 2) * 32000).read_to_end(&mut pcm)?;
        pcm.truncate(length as usize * 32000);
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
pub(super) fn decode_pcm(
    mpv: &Path,
    video: &Path,
    track: usize,
    start: u64,
    length: u64,
    mix: Mix,
    stop: &AtomicBool,
) -> Result<Vec<u8>, AppError> {
    let (seek, filter) = audio_window(start, length, mix)?;
    let mut decode = Command::new(mpv);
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
        .arg(filter)
        .arg(format!("--aid={track}"))
        .arg(format!("--start={seek}"))
        .arg(format!("--length={}", length + (start - seek)))
        .arg("--")
        .arg(video);
    let begin = Instant::now();
    let mut data = run(&mut decode, stop, length, 30, "无法读取当前视频音轨。");
    if data.is_err() && !stop.load(Ordering::Acquire) {
        crate::logging::write("warn", "whisper", "音轨解码失败，重试当前片段", None);
        data = run(&mut decode, stop, length, 30, "无法读取当前视频音轨。");
    }
    let data = data?;
    crate::logging::write(
        "info",
        "whisper",
        &format!(
            "decode={}ms seek={seek}s start={start}s timeline=pts pcm={}ms",
            begin.elapsed().as_millis(),
            data.len() / 32
        ),
        None,
    );
    Ok(data)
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
        let data = self.decode_window(video, track, start, stop)?;
        self.transcribe(&data, start, stop)
    }

    fn decode_window(
        &self,
        video: &Path,
        track: usize,
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Vec<u8>, AppError> {
        decode_pcm(&self.mpv, video, track, start, WINDOW, Mix::Dialogue, stop)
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
        let frames = match &self.detector {
            Some(detector) => match detector.analyze(dir, data, stop)? {
                Some(frames) => frames,
                None => return Ok(vec![]),
            },
            None => Vec::new(),
        };
        if self.resident.backend() != super::catalog::Backend::Whisper {
            let mut cues = Vec::new();
            for span in super::utterance::spans(data, &frames) {
                let part = &data[span.clone()];
                let mut input = part.to_vec();
                // whisper.cpp needs at least one second even for an interjection.
                if self.resident.backend() == super::catalog::Backend::Anime {
                    input.resize(input.len().max(32000), 0);
                }
                let result = self.resident.recognize(
                    dir,
                    &self.model,
                    &self.language,
                    &input,
                    0,
                    0,
                    stop,
                )?;
                for mut cue in result.cues {
                    if !cue.text.chars().any(char::is_alphanumeric) {
                        continue;
                    }
                    cue.start = start as f64 + span.start as f64 / 32000.;
                    cue.end = start as f64 + span.end as f64 / 32000.;
                    cue.marks.clear();
                    cues.push(cue);
                }
            }
            return Ok(cues);
        }
        let mut rows = self
            .resident
            .recognize(dir, &self.model, &self.language, data, offset, start, stop)?
            .cues;
        if let Some(cue) = rows.first_mut() {
            align_onset(data, first, start, cue);
        }
        super::speech_onset::delay_early_lines(data, start, &mut rows);
        super::speech_onset::align_voice(&frames, start, &mut rows);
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
    #[ignore = "requires an explicitly selected PCM excerpt, its transcript and installed models"]
    fn real_model_dialogue() {
        let path = |key| std::path::PathBuf::from(std::env::var_os(key).expect(key));
        let model_id = std::env::var("SUBTITLE_TEST_ID").unwrap();
        let backend = super::super::models::model(&model_id).unwrap().backend();
        let pcm = std::fs::read(path("SUBTITLE_TEST_PCM")).unwrap();
        let expected = std::env::var("SUBTITLE_TEST_TEXT").unwrap();
        let engine = Engine {
            resident: Resident::new(backend),
            detector: Some(super::super::resident::Detector::default()),
            mpv: Default::default(),
            whisper: path("SUBTITLE_WORKERS").join("atelier-speech-vulkan.exe"),
            model: path("SUBTITLE_TEST_MODEL"),
            language: std::env::var("SUBTITLE_TEST_LANGUAGE").unwrap(),
        };
        let stop = AtomicBool::new(false);
        let cues = engine.transcribe(&pcm, 0, &stop).unwrap();
        let text = cues.iter().map(|c| c.text.as_str()).collect::<String>();
        println!("file={text}");
        assert!(text.contains(&expected));
        assert!(cues
            .iter()
            .all(|c| c.start >= 0. && c.end > c.start && c.end <= pcm.len() as f64 / 32000.));
        let mut samples: Vec<_> = pcm
            .chunks_exact(2)
            .map(|s| i16::from_le_bytes([s[0], s[1]]))
            .collect();
        samples.resize(samples.len() + 32000, 0);
        let mut window = super::super::live::Window::default();
        let mut lines = Vec::new();
        for chunk in samples.chunks(8000) {
            if let Some(line) = window.push(1, chunk, &engine, &stop, true).unwrap() {
                lines.push(line);
            }
        }
        println!("capture={lines:?}");
        assert!(lines.iter().any(|l| l.contains(&expected)));
    }

    #[test]
    fn pts_windows_include_preroll_without_moving_the_origin() {
        assert_eq!(audio_window(0, WINDOW, Mix::Dialogue).unwrap().0, 0);
        let (seek, filter) = audio_window(336, WINDOW, Mix::Dialogue).unwrap();
        assert_eq!(seek, 335);
        assert!(!filter.contains("ochl="));
        assert!(audio_window(20, 70, Mix::Concert)
            .unwrap()
            .1
            .contains(":ochl=mono:osf=s16,"));
        assert!(filter.contains("atrim=start=336:end=348,asetpts=PTS-336/TB"));
        assert!(audio_window(u64::MAX, WINDOW, Mix::Dialogue).is_err());
    }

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
    #[ignore = "requires an explicitly selected local dialogue excerpt and bundled speech workers"]
    fn probe_dialogue_onsets() {
        let file = |name| std::path::PathBuf::from(std::env::var_os(name).expect(name));
        let engine = Engine {
            resident: Resident::default(),
            detector: Some(super::super::resident::Detector::default()),
            mpv: file("SUBTITLE_TEST_MPV"),
            whisper: file("SUBTITLE_TEST_CLI"),
            model: file("SUBTITLE_TEST_MODEL"),
            language: std::env::var("SUBTITLE_TEST_LANGUAGE").unwrap(),
        };
        let stop = AtomicBool::new(false);
        let movie = file("SUBTITLE_TEST_VIDEO");
        let first: u64 = std::env::var("SUBTITLE_TEST_START")
            .unwrap()
            .parse()
            .unwrap();
        let end: u64 = std::env::var("SUBTITLE_TEST_END").unwrap().parse().unwrap();
        assert!(first < end && end - first <= 120);
        for start in (first..end).step_by(WINDOW as usize) {
            let mut pcm = engine.decode_window(&movie, 1, start, &stop).unwrap();
            pcm.truncate((end - start) as usize * 32000);
            for cue in engine.transcribe(&pcm, start, &stop).unwrap() {
                let onset = cue.marks.first().map_or(cue.start, |m| m.start);
                assert!(onset >= start as f64 && onset <= cue.end);
                println!("window={start} onset={onset:.3} end={:.3}", cue.end);
            }
        }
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
            let stop = AtomicBool::new(false);
            let pcm = engine.decode_window(&movie, 1, start, &stop).unwrap();
            // The fixture has a faint transient before the first spoken word.
            // Check the known loud attacks independently of model alignment.
            let sample = pcm
                .chunks_exact(2)
                .position(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() >= 1000)
                .unwrap();
            let actual = start as f64 + sample as f64 / 16000.;
            println!("block={start} pcm_onset={actual:.5}");
            assert!((actual - onset).abs() < 0.02);
            let rows = engine.transcribe(&pcm, start, &stop).unwrap();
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
