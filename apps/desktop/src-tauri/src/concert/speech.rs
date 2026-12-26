use crate::subtitles::Detector;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

// The concert worker has its own lifetime and never takes audio from subtitles.
#[derive(Default)]
pub struct Speech(Mutex<Option<Arc<Session>>>);

pub(super) struct Session {
    id: String,
    dir: PathBuf,
    detector: Detector,
    stopped: AtomicBool,
}

impl Speech {
    pub(super) fn open(&self, id: &str, dir: PathBuf) -> Option<Arc<Session>> {
        let mut slot = self.0.lock().ok()?;
        if let Some(current) = slot.as_ref() {
            if current.id == id {
                return Some(current.clone());
            }
            current.stopped.store(true, Ordering::Release);
        }
        let session = Arc::new(Session {
            id: id.to_owned(),
            // Match the ordinary Win32 model paths used by the subtitle worker.
            dir: PathBuf::from(dir.to_string_lossy().trim_start_matches(r"\\?\")),
            detector: Detector::default(),
            stopped: AtomicBool::new(false),
        });
        *slot = Some(session.clone());
        Some(session)
    }

    pub(super) fn close(&self, id: &str) {
        if let Ok(mut slot) = self.0.lock() {
            if let Some(current) = slot.take_if(|s| s.id == id) {
                current.stopped.store(true, Ordering::Release);
            }
        }
    }
}

impl Session {
    pub(super) fn talking(&self, samples: &[i16], pauses: bool) -> bool {
        // A sustained backing track can trigger VAD on vocals. Require gaps
        // in the level as well as at least 640 ms of speech in three seconds.
        if !pauses {
            return false;
        }
        let pcm: Vec<_> = samples.iter().flat_map(|v| v.to_le_bytes()).collect();
        matches!(self.detector.analyze(&self.dir, &pcm, &self.stopped),
            Ok(Some(flags)) if flags.iter().filter(|&&v| v == b'1').count() >= 20)
    }
}

pub(super) fn levels(samples: &[i16]) -> (bool, f64) {
    let mut power: Vec<u64> = samples
        .chunks_exact(512)
        .map(|frame| frame.iter().map(|&s| i64::from(s).pow(2) as u64).sum())
        .collect();
    power.sort_unstable();
    // 12 dB between quiet and loud frames, robust to isolated peaks.
    let n = power.len();
    let pauses = n > 0 && power[9 * n / 10] > 16 * power[n / 10];
    let mean = power.iter().sum::<u64>() as f64 / (n.max(1) * 512) as f64;
    (pauses, 10.0 * (1.0 + mean).log10())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concert_rejects_constant_levels_and_isolated_peaks() {
        let mut samples = vec![0; 48_000];
        assert!(!levels(&samples).0);
        samples[0] = i16::MAX;
        assert!(!levels(&samples).0);
        samples.fill(i16::MIN);
        assert!(!levels(&samples).0);
        samples[..16_000].fill(0);
        assert!(levels(&samples).0);
    }

    #[test]
    #[ignore = "requires bundled Silero CPU worker and benchmark speech"]
    fn concert_real_voice() {
        let dir = PathBuf::from(std::env::var_os("SUBTITLE_WORKERS").unwrap());
        let pcm = std::fs::read(dir.join("benchmark.pcm")).unwrap();
        let worker = Speech::default();
        let session = worker.open("test", dir).unwrap();
        let samples: Vec<_> = pcm
            .chunks_exact(2)
            .map(|v| i16::from_le_bytes([v[0], v[1]]))
            .collect();
        for window in samples[..144_000].chunks_exact(48_000) {
            assert!(session.talking(window, levels(window).0));
        }
        worker.close("test");
        assert!(!session.talking(&samples[..48_000], true));
    }
}
