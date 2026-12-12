//! Optical playback has no file to read ahead. Keep a short PCM history
//! scoped to one capture generation. None holds the visible line, "" clears it.
use super::{error, recognition::Engine};
use discatelier_contracts::AppError;
use std::sync::atomic::AtomicBool;

const HALF: usize = 16000; // 500 ms, mono 16-bit PCM at 16 kHz, in bytes
const LIMIT: usize = 4 * HALF;
const FRAME: usize = 1024; // 32 ms of PCM
const SOFT_LIMIT: usize = 48 * FRAME; // look for a breath after 1.536 s
const CONTEXT_LIMIT: usize = 2 * LIMIT;

#[derive(Default)]
pub(super) struct Window {
    generation: u64,
    pcm: Vec<u8>,
    overlap: usize,
    previous: String,
    quiet: usize,
    previewed: bool,
}

impl Engine {
    pub(super) fn preload_live(&self, stop: &AtomicBool) {
        let Some(dir) = self.whisper.parent() else {
            return;
        };
        std::thread::scope(|scope| {
            if let Some(vad) = &self.detector {
                scope.spawn(|| {
                    let _ = vad.analyze(dir, &[0; HALF], stop);
                });
            }
            self.resident
                .preload(dir, &self.model, &self.language, stop);
        });
    }
}

#[derive(Debug, PartialEq)]
enum Action {
    Quiet,
    Wait,
    End(usize),
    Continue(usize),
}

fn segment(flags: Option<&[u8]>, overlap: usize, fresh: usize) -> Action {
    let Some(flags) = flags else {
        return Action::Quiet;
    };
    if !flags.is_empty() {
        let first = overlap.div_ceil(FRAME).min(flags.len());
        let Some(onset) = flags[first..].iter().position(|&v| v == b'1') else {
            return Action::Quiet;
        };
        // Inspect internal pauses too. Audio following a boundary belongs to
        // the next utterance, even when both arrived in one read.
        let complete = (overlap + fresh) / FRAME;
        let mut quiet = 0;
        let mut breath = None;
        for (i, &flag) in flags
            .iter()
            .enumerate()
            .take(complete)
            .skip(first + onset + 1)
        {
            if flag == b'1' {
                quiet = 0;
                continue;
            }
            quiet += 1;
            let end = (i + 1) * FRAME;
            if quiet >= 8 {
                return Action::End(end);
            }
            if quiet >= 4 && end >= overlap + HALF * 2 {
                breath = Some(end);
            }
        }
        if fresh >= SOFT_LIMIT {
            if let Some(end) = breath {
                return Action::End(end);
            }
            return Action::Continue(overlap + fresh);
        }
    }
    if fresh >= LIMIT {
        Action::Continue(overlap + fresh)
    } else {
        Action::Wait
    }
}

fn without_repeat<'a>(previous: &str, text: &'a str) -> &'a str {
    // Only remove an exact suffix repeated by the overlapping window.
    for (i, _) in previous.char_indices() {
        let suffix = &previous[i..];
        if suffix.chars().count() >= 2 {
            if let Some(rest) = text.strip_prefix(suffix) {
                return rest.trim_start();
            }
        }
    }
    text
}

impl Window {
    pub(super) fn push(
        &mut self,
        generation: u64,
        samples: &[i16],
        engine: &Engine,
        stop: &AtomicBool,
        complete_only: bool,
    ) -> Result<Option<String>, AppError> {
        if generation != self.generation {
            *self = Self {
                generation,
                ..Self::default()
            };
        }
        let dir = engine
            .whisper
            .parent()
            .ok_or_else(|| error("无法定位识别组件。"))?;
        self.pcm
            .extend(samples.iter().flat_map(|s| s.to_le_bytes()));
        let fresh = self.pcm.len() - self.overlap;
        let flags = if self.pcm.iter().all(|&v| v == 0) {
            None
        } else if let Some(detector) = &engine.detector {
            detector.analyze(dir, &self.pcm, stop)?
        } else {
            Some(Vec::new())
        };
        let action = segment(flags.as_deref(), self.overlap, fresh);
        // A sustained utterance can be shown early. Keep the actual audio and
        // revise that same line at the pause, instead of starting its second
        // half with a fragment of the last word.
        let provisional = matches!(action, Action::Continue(_))
            && flags.as_ref().is_some_and(|f| !f.is_empty())
            && fresh < CONTEXT_LIMIT;
        if provisional && (self.previewed || complete_only) {
            return Ok(None);
        }
        let end = match action {
            Action::Wait => return Ok(None),
            Action::Quiet => {
                self.quiet += fresh;
                self.previous.clear();
                self.previewed = false;
                self.keep_tail();
                return Ok((self.quiet >= 3 * HALF).then(String::new));
            }
            Action::End(end) | Action::Continue(end) => end,
        };
        self.quiet = 0;
        // Whisper needs enough input for a short interjection. Pad locally
        // instead of waiting for a second of additional playback.
        let mut input = self.pcm[..end].to_vec();
        input.resize(input.len().max(2 * HALF), 0);
        let result =
            engine
                .resident
                .recognize(dir, &engine.model, &engine.language, &input, 0, 0, stop)?;
        let full = result
            .cues
            .into_iter()
            .filter(|c| c.end > self.overlap as f64 / 32000.)
            .map(|cue| cue.text)
            .collect::<Vec<_>>()
            .join(" ");
        let line = without_repeat(&self.previous, &full).to_owned();
        self.previewed = provisional;
        if !provisional {
            if matches!(action, Action::Continue(_)) {
                self.previous = full;
                self.keep_tail();
            } else {
                self.previous.clear();
                self.pcm.drain(..end);
                self.overlap = 0;
            }
        }
        // A trailing punctuation token must not replace a readable caption.
        Ok(line.chars().any(char::is_alphanumeric).then_some(line))
    }

    fn keep_tail(&mut self) {
        self.pcm.drain(..self.pcm.len().saturating_sub(HALF));
        self.overlap = self.pcm.len();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn speech_boundary_and_continuous_fallback() {
        assert_eq!(
            segment(Some(b"1111111100000000"), 0, 16 * FRAME),
            Action::End(16 * FRAME)
        );
        assert_eq!(segment(Some(b"1111111100000000"), 0, HALF), Action::Wait);
        assert_eq!(segment(Some(b"0011111111111111"), 0, HALF), Action::Wait);
        assert_eq!(
            segment(Some(&[b'1'; 79]), 0, LIMIT + HALF),
            Action::Continue(LIMIT + HALF)
        );
        assert_eq!(segment(Some(b""), 0, LIMIT), Action::Continue(LIMIT));
        assert_eq!(segment(None, 0, LIMIT), Action::Quiet);
        assert_eq!(
            segment(Some(b"11111111111111110000000000000000"), HALF, HALF),
            Action::Quiet
        );
    }
    #[test]
    fn internal_pause_preserves_the_next_onset() {
        let flags = b"00111111000000001111";
        assert_eq!(
            segment(Some(flags), 0, flags.len() * FRAME),
            Action::End(16 * FRAME)
        );
        let mut flags = [b'1'; 64];
        flags[42..47].fill(b'0');
        assert_eq!(
            segment(Some(&flags), 0, 64 * FRAME),
            Action::End(47 * FRAME)
        );
        assert_eq!(segment(Some(&flags[..47]), 0, 47 * FRAME), Action::Wait);
    }
    #[test]
    fn overlap_is_removed_only_from_the_start() {
        assert_eq!(without_repeat("前半段", "半段后续"), "后续");
        assert_eq!(without_repeat("前半段", "新句半段"), "新句半段");
    }
    #[test]
    #[ignore = "requires staged speech workers and a local model"]
    fn sample() {
        use super::super::resident::{Detector, Resident};
        use std::{path::PathBuf, time::Instant};
        let dir = PathBuf::from(std::env::var_os("SUBTITLE_WORKERS").unwrap());
        let engine = Engine {
            resident: Resident::default(),
            detector: Some(Detector::default()),
            mpv: PathBuf::new(),
            whisper: dir.join("atelier-speech-cpu.exe"),
            model: std::env::var_os("SUBTITLE_TEST_MODEL").unwrap().into(),
            language: "en".into(),
        };
        let stop = AtomicBool::new(false);
        let now = Instant::now();
        engine.preload_live(&stop);
        println!("preload {:?}", now.elapsed());
        let pcm = std::fs::read(dir.join("benchmark.pcm")).unwrap();
        let mut w = Window::default();
        let mut words = String::new();
        let mut audio = 0;
        for chunk in pcm.chunks(4 * FRAME) {
            audio += chunk.len();
            let samples = chunk
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]))
                .collect::<Vec<_>>();
            let start = Instant::now();
            if let Some(text) = w.push(1, &samples, &engine, &stop, false).unwrap() {
                if !text.is_empty() {
                    println!(
                        "audio={}ms processing={:?} {}",
                        audio / 32,
                        start.elapsed(),
                        text
                    );
                    assert!(text.chars().any(char::is_alphanumeric));
                    if text.contains("in the morning") {
                        assert!(
                            text.to_lowercase().contains("station"),
                            "detached ending: {text}"
                        );
                    }
                    words.push_str(&text.to_lowercase());
                }
            }
        }
        for word in ["station", "library", "water"] {
            assert!(words.contains(word), "missing {word}");
        }
        let mut bilingual = Window::default();
        let mut lines = Vec::new();
        for chunk in pcm.chunks(4 * FRAME) {
            let samples: Vec<_> = chunk
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]))
                .collect();
            if let Some(line) = bilingual.push(2, &samples, &engine, &stop, true).unwrap() {
                if !line.is_empty() {
                    lines.push(line.to_lowercase());
                }
            }
        }
        assert_eq!(
            lines.len(),
            3,
            "expected one translation request per utterance: {lines:?}"
        );
        for (line, ending) in lines.iter().zip(["morning", "lunch", "water"]) {
            assert!(line.contains(ending), "{line}");
        }
        let now = Instant::now();
        let old = engine
            .resident
            .recognize(&dir, &engine.model, "en", &pcm[..8 * HALF], 0, 0, &stop)
            .unwrap();
        println!(
            "baseline audio=4000ms processing={:?} cues={}",
            now.elapsed(),
            old.cues.len()
        );
    }
}
