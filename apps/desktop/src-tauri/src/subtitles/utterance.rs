//! Split a pre-read file window when the recognizer returns text without timestamps.
//! Keep absolute sample boundaries: decoder time never becomes subtitle time.
use std::ops::Range;
const FRAME: usize = 1024; // 32 ms at 16 kHz, mono S16LE

pub(super) fn spans(pcm: &[u8], vad: &[u8]) -> Vec<Range<usize>> {
    let frames: Vec<bool> = if vad.len() == pcm.len().div_ceil(FRAME) {
        vad.iter().map(|&v| v == b'1').collect()
    } else {
        // With optional VAD off, split on near-silence without rejecting soft speech.
        pcm.chunks(FRAME)
            .map(|frame| {
                frame
                    .chunks_exact(2)
                    .any(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() >= 24)
            })
            .collect()
    };
    let mut result = Vec::new();
    let mut first = None;
    let mut last = 0;
    for (i, &speech) in frames.iter().enumerate() {
        if speech {
            first.get_or_insert(i);
            last = i;
        }
        if let Some(begin) = first {
            if i - last >= 8 || i + 1 == frames.len() || i - begin >= 187 {
                let from = begin.saturating_sub(2) * FRAME;
                let to = ((last + 2) * FRAME).min(pcm.len());
                let prior = result.last().map_or(0, |r: &Range<usize>| r.end);
                if from.max(prior) < to {
                    result.push(from.max(prior)..to);
                }
                first = None;
            }
        }
    }
    result
}

#[test]
fn separated_lines_keep_their_own_timeline() {
    let pcm = vec![0; 48 * FRAME];
    let mut flags = vec![b'0'; 48];
    flags[4..12].fill(b'1');
    flags[28..39].fill(b'1');
    assert_eq!(
        spans(&pcm, &flags),
        vec![2 * FRAME..13 * FRAME, 26 * FRAME..40 * FRAME]
    );
    assert!(spans(&pcm, &[]).is_empty());
}
