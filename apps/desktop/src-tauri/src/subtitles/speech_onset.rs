//! Align early Whisper boundaries with speech within the original cue.
//! Each line is independent so one correction cannot shift later dialogue.
use super::timing::Cue;

const FRAME: f64 = 0.02;

// Silero V5 uses 512 samples at 16 kHz. Only move a cue across a
// non-speech gap, never backdate an existing onset or cross the next cue.
pub(super) fn align_voice(flags: &[u8], start: u64, cues: &mut [Cue]) {
    const STEP: f64 = 512. / 16000.;
    if flags.is_empty() {
        return;
    }
    for i in 0..cues.len() {
        let limit = cues
            .get(i + 1)
            .map_or(cues[i].end, |next| next.start.min(cues[i].end));
        let cue = &mut cues[i];
        let at = cue
            .marks
            .first()
            .map_or(cue.start, |m| m.start.max(cue.start));
        let from = ((at - start as f64) / STEP).floor() as usize;
        let until = (((limit - start as f64) / STEP).ceil() as usize).min(flags.len());
        let Some(region) = flags.get(from..until) else {
            continue;
        };
        // Ignore isolated detections. Keep a short lead for soft consonants
        // that precede a sustained detection. Continuous speech stays intact.
        // A coarse boundary can still be inside the previous speaker's tail.
        // Only skip that tail if it is short, crosses the boundary, and is
        // followed by a clear pause and a second sustained speech island.
        let mut offset = 0;
        if i > 0 && from > 0 && flags[from - 1] == b'1' {
            let tail = region.iter().take_while(|&&v| v == b'1').count();
            let gap = region[tail..].iter().take_while(|&&v| v == b'0').count();
            if tail <= 10 && gap >= 7 {
                offset = tail;
            }
        }
        let Some(index) = region[offset..].windows(3).position(|w| w == b"111") else {
            continue;
        };
        let first = offset + index;
        if first <= 5 || region[offset] == b'1' {
            continue;
        }
        let onset = start as f64 + (from + first - 5) as f64 * STEP;
        if onset <= at || onset >= limit - 0.12 {
            continue;
        }
        let scale = (cue.end - onset) / (cue.end - at);
        cue.start = onset;
        for mark in &mut cue.marks {
            mark.start = onset + (mark.start - at).max(0.) * scale;
            mark.end = (onset + (mark.end - at).max(0.) * scale).max(mark.start);
        }
    }
}

pub(super) fn delay_early_lines(pcm: &[u8], start: u64, cues: &mut [Cue]) {
    if cues.is_empty() {
        return;
    }
    let levels: Vec<f64> = pcm
        .chunks_exact(640)
        .map(|frame| {
            let power = frame
                .chunks_exact(2)
                .map(|pair| f64::from(i16::from_le_bytes([pair[0], pair[1]])).powi(2))
                .sum::<f64>();
            (power / 320.).sqrt()
        })
        .collect();
    for cue in cues {
        let at = cue
            .marks
            .first()
            .map_or(cue.start, |m| m.start.max(cue.start));
        let index = ((at - start as f64) / FRAME).ceil() as usize;
        // Require at least 120 ms of near silence. Ambiguous audio, including
        // music under dialogue, must not cause an arbitrary delay.
        let Some(tail) = levels.get(index..) else {
            continue;
        };
        let quiet = tail.iter().take(51).take_while(|&&v| v < 48.).count();
        if !(6..=50).contains(&quiet) {
            continue;
        }
        let Some(pair) = tail.get(quiet..quiet + 2) else {
            continue;
        };
        if pair.iter().any(|&v| v < 120.) {
            continue;
        }
        let onset = start as f64 + (index + quiet) as f64 * FRAME;
        if onset >= cue.end - 0.12 {
            continue;
        }
        cue.start = onset;
        for mark in &mut cue.marks {
            mark.start = mark.start.max(onset);
            mark.end = mark.end.max(mark.start);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::timing::Mark;
    use super::*;

    #[test]
    fn previous_voice_must_end_before_a_new_onset_is_used() {
        let mut flags = vec![b'0'; 100];
        flags[5..36].fill(b'1');
        flags[50..78].fill(b'1');
        let mut rows = [0., 1.].map(|start| Cue {
            start,
            end: start + 1.,
            text: "test".into(),
            marks: vec![],
        });
        align_voice(&flags, 0, &mut rows);
        assert_eq!(rows[0].start, 0.);
        assert!((rows[1].start - 1.44).abs() < 0.001);
    }

    #[test]
    fn voice_after_a_gap_keeps_word_order_and_never_uses_the_next_line() {
        let mut flags = vec![b'0'; 375];
        flags[32..34].fill(b'1');
        flags[76..116].fill(b'1');
        let cue = |end| Cue {
            start: 24.,
            end,
            text: "test".into(),
            marks: vec![
                Mark {
                    index: 0,
                    start: 24.,
                    end: 25.,
                },
                Mark {
                    index: 2,
                    start: 25.,
                    end,
                },
            ],
        };
        let mut rows = [cue(28.)];
        align_voice(&flags, 24, &mut rows);
        assert!((rows[0].start - 26.272).abs() < 0.001);
        assert_eq!(rows[0].start, rows[0].marks[0].start);
        assert!(rows[0].marks[1].start > rows[0].start);
        assert_eq!(rows[0].marks[1].end, 28.);
        let mut brief = [cue(25.)];
        align_voice(&flags, 24, &mut brief);
        assert_eq!(brief[0].start, 24.);
        flags[0..8].fill(b'1');
        let mut continuous = [cue(28.)];
        align_voice(&flags, 24, &mut continuous);
        assert_eq!(continuous[0].start, 24.);
    }

    #[test]
    fn waits_for_later_speech_but_leaves_continuous_audio_and_clicks_alone() {
        let pcm: Vec<u8> = (0..150)
            .flat_map(|i| {
                let sample: i16 = if i < 40 || i == 60 || i >= 120 {
                    800
                } else {
                    0
                };
                sample.to_le_bytes().repeat(320)
            })
            .collect();
        let line = |start: f64| Cue {
            start,
            end: start + 1.,
            text: "test".into(),
            marks: vec![Mark {
                index: 0,
                start,
                end: start + 0.2,
            }],
        };
        let mut rows = [line(12.), line(13.), line(14.)];
        delay_early_lines(&pcm, 12, &mut rows);
        assert_eq!(rows[0].start, 12.);
        assert_eq!(rows[1].start, 13.);
        assert_eq!(rows[2].start, 14.4);
        assert_eq!(rows[2].marks[0].start, 14.4);
    }
}
