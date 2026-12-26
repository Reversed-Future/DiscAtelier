use super::analysis::Job;
use crate::subtitles::singing::{Sample, Singer};
use discatelier_contracts::AppError;
use discatelier_netease_runtime::Runtime;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

fn phrase(lines: &[String]) -> Option<String> {
    let mut best = None;
    for line in lines {
        for part in line.split(|c| !matches!(c,'ぁ'..='ん'|'ァ'..='ヶ'|'一'..='龯'|'々'|'ー'))
        {
            let chars: Vec<_> = part.chars().collect();
            if chars.len() < 6 {
                continue;
            }
            for s in chars.windows(14.min(chars.len())) {
                let unique: HashSet<char> = s.iter().copied().collect();
                if unique.len() < 5 {
                    continue;
                }
                let q: String = s.iter().collect();
                if ["視聴", "字幕", "チャンネル", "ありがとうございました"]
                    .iter()
                    .any(|term| q.contains(term))
                {
                    continue;
                }
                let score = s.len()
                    + unique.len()
                    + 2 * unique.iter().filter(|&&c| matches!(c, '一'..='龯')).count();
                best = best.max(Some((score, q)));
            }
        }
    }
    best.map(|(_, q)| q)
}

#[derive(Default)]
pub(super) struct Votes {
    parts: HashSet<[char; 5]>,
    first: HashMap<u64, u64>,
    requests: usize,
    samples: Vec<Sample>,
}
impl Votes {
    pub fn full(&self) -> bool {
        self.requests >= 22
    }
    fn accept(&mut self, q: &str) -> bool {
        let chars: Vec<_> = q.chars().collect();
        let mut blocks = chars.windows(5).map(|x| <[char; 5]>::try_from(x).unwrap());
        if self.full() || blocks.clone().any(|b| self.parts.contains(&b)) {
            return false;
        }
        self.parts.extend(&mut blocks);
        self.requests += 1;
        true
    }
    fn confirmed(&mut self, id: u64, start: u64) -> bool {
        let first = *self.first.entry(id).or_insert(start);
        start.saturating_sub(first) >= 14
    }

    pub fn identify(
        &mut self,
        job: &Job,
        models: &[Singer],
        service: &Runtime,
        pcm: &[u8],
        start: u64,
    ) -> Result<Option<Value>, AppError> {
        let mut failure = None;
        let mut worked = false;
        for model in models {
            job.check()?;
            if self.full() {
                break;
            }
            let lines = match model.transcribe(&job.dir, pcm, start, &job.stop) {
                Ok(lines) => {
                    worked = true;
                    lines
                }
                Err(e) => {
                    failure = Some(e);
                    continue;
                }
            };
            let texts: Vec<_> = lines.iter().map(|line| line.text.clone()).collect();
            let remaining = 192usize.saturating_sub(self.samples.len());
            self.samples.extend(lines.into_iter().take(remaining));
            let Some(query) = phrase(&texts) else {
                continue;
            };
            if !self.accept(&query) {
                continue;
            }
            // One request at a time. No transcript or excerpt in app logs or storage.
            let mut last = job
                .last
                .lock()
                .map_err(|_| AppError::new("concert", "识曲任务已中断。"))?;
            while last.is_some_and(|t| t.elapsed() < Duration::from_millis(1050)) {
                job.check()?;
                std::thread::sleep(Duration::from_millis(40));
            }
            job.check()?;
            *last = Some(Instant::now());
            let reply = service.request("concertPhrase", json!({"query":query}))?;
            job.check()?;
            if let Some(id) = reply[0]["id"].as_u64() {
                if self.confirmed(id, start) {
                    let mut hit = reply[0].clone();
                    hit["samples"] = json!(std::mem::take(&mut self.samples));
                    return Ok(Some(hit));
                }
            }
        }
        if !worked {
            if let Some(e) = failure {
                return Err(e);
            }
        }
        Ok(None)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn concert_only_distinct_phrases_and_disjoint_audio_count() {
        let mut v = Votes::default();
        assert!(phrase(&[
            "字幕テスト".into(),
            "ありがとうございました".into(),
            "ああああああ".into()
        ])
        .is_none());
        let q = phrase(&["これは音声検索の動作確認です。".into()]).unwrap();
        assert!(q.chars().count() <= 14);
        assert!(v.accept(&q));
        assert!(!v.accept("音声検索の動作確認"));
        assert!(!v.confirmed(1, 10));
        assert!(!v.confirmed(1, 10));
        assert!(!v.confirmed(1, 23));
        assert!(!v.confirmed(2, 24));
        assert!(v.confirmed(1, 24));
    }
}
