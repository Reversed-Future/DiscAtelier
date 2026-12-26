//! Reuse the installed speech engines independently of the subtitle job.
use super::{models, recognition::decode_pcm, resident::Resident};
use discatelier_contracts::AppError;
use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

#[derive(serde::Serialize)]
pub(crate) struct Sample {
    pub text: String,
    start: f64,
    end: f64,
    coarse: bool,
}

pub(crate) struct Singer {
    pub id: &'static str,
    model: PathBuf,
    worker: Resident,
}

pub(crate) fn installed(root: &Path) -> Vec<Singer> {
    // Prefer Turbo, then the largest installed general Whisper. No implicit downloads.
    let find = |id: &str| {
        let m = models::model(id).ok()?;
        models::installed(root, m).then(|| Singer {
            id: m.id,
            model: models::path(root, m),
            worker: Resident::new(m.backend()),
        })
    };
    [
        "large-v3-turbo",
        "large-v3",
        "medium",
        "small",
        "base",
        "tiny",
        "anime-whisper",
    ]
    .into_iter()
    .find_map(find)
    .into_iter()
    .chain(find("qwen3-asr-0.6b"))
    .collect()
}

impl Singer {
    pub(crate) fn transcribe(
        &self,
        dir: &Path,
        pcm: &[u8],
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Vec<Sample>, AppError> {
        Ok(self
            .worker
            .recognize(dir, &self.model, "ja", pcm, 0, start, stop)?
            .cues
            .into_iter()
            .map(|c| Sample {
                text: c.text,
                start: c.start,
                end: c.end,
                coarse: c.marks.is_empty(),
            })
            .collect())
    }
}

pub(crate) struct Audio {
    pub video: PathBuf,
    pub track: usize,
    pub mpv: PathBuf,
}

impl Audio {
    pub fn read(&self, start: u64, length: u64, stop: &AtomicBool) -> Result<Vec<u8>, AppError> {
        decode_pcm(
            &self.mpv,
            &self.video,
            self.track,
            start,
            length,
            super::recognition::Mix::Concert,
            stop,
        )
    }
}
