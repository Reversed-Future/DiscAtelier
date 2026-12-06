//! Session-local output measurement. Only the playback worker calls libVLC.
use crate::{ffi::Handle, player::Player};
use std::{
    collections::VecDeque,
    ffi::{c_float, c_int},
    time::{Duration, Instant},
};

// VLC 3 libvlc_media.h, libvlc_media_stats_t (including unused output fields).
#[repr(C)]
#[derive(Default)]
pub(crate) struct MediaStats {
    i_read_bytes: c_int,
    f_input_bitrate: c_float,
    i_demux_read_bytes: c_int,
    f_demux_bitrate: c_float,
    i_demux_corrupted: c_int,
    i_demux_discontinuity: c_int,
    i_decoded_video: c_int,
    i_decoded_audio: c_int,
    i_displayed_pictures: c_int,
    i_lost_pictures: c_int,
    i_played_abuffers: c_int,
    i_lost_abuffers: c_int,
    i_sent_packets: c_int,
    i_sent_bytes: c_int,
    f_send_bitrate: c_float,
}

pub(crate) type GetStats = unsafe extern "C" fn(Handle, *mut MediaStats) -> c_int;

pub(crate) fn displayed(player: &Player, read: GetStats) -> Option<i32> {
    #[cfg(windows)]
    if let Some(count) = crate::interpolation::presented() {
        return Some(count);
    }
    let mut stats = MediaStats::default();
    unsafe {
        let media = (player.api.libvlc_media_player_get_media)(player.handle);
        if media.is_null() {
            return None;
        }
        let available = read(media, &mut stats);
        (player.api.libvlc_media_release)(media);
        (available != 0 && stats.i_displayed_pictures >= 0).then_some(stats.i_displayed_pictures)
    }
}

// VLC 3 libvlc_video_track_t through i_frame_rate_den. Only read for video.
#[repr(C)]
struct VideoTrackPrefix {
    height: u32,
    width: u32,
    sar_num: u32,
    sar_den: u32,
    frame_rate_num: u32,
    frame_rate_den: u32,
}

fn nominal(num: u32, den: u32) -> Option<f64> {
    (num > 0 && den > 0).then(|| f64::from(num) / f64::from(den))
}

pub(crate) fn source(player: &Player) -> Option<f64> {
    let api = &player.api;
    unsafe {
        let selected = api.video_track().map_or(-1, |get| get(player.handle));
        let media = (api.libvlc_media_player_get_media)(player.handle);
        if media.is_null() {
            return None;
        }
        let mut list = std::ptr::null_mut();
        let count = (api.libvlc_media_tracks_get)(media, &mut list);
        let mut rate = None;
        let mut videos = 0;
        if !list.is_null() {
            for i in 0..count {
                let Some(track) = (*list.add(i as usize)).as_ref() else {
                    continue;
                };
                if track.track_type != 1 {
                    continue;
                }
                videos += 1;
                if selected < 0 || selected == track.id {
                    rate = track
                        .audio
                        .cast::<VideoTrackPrefix>()
                        .as_ref()
                        .and_then(|v| nominal(v.frame_rate_num, v.frame_rate_den));
                }
            }
            (api.libvlc_media_tracks_release)(list, count);
        }
        (api.libvlc_media_release)(media);
        if selected < 0 && videos != 1 {
            None
        } else {
            rate
        }
    }
}

#[derive(Default)]
pub(crate) struct Window {
    samples: VecDeque<(Instant, i32)>,
    pub source: Option<f64>,
}

impl Window {
    pub fn reset(&mut self) {
        self.samples.clear();
    }

    pub fn sample(&mut self, now: Instant, count: Option<i32>) {
        let Some(count) = count else {
            return self.reset();
        };
        if let Some(&(last, previous)) = self.samples.back() {
            if count < previous || now - last > Duration::from_secs(1) {
                self.reset();
            } else if now - last < Duration::from_millis(50) {
                return;
            }
        }
        self.samples.push_back((now, count));
        while self
            .samples
            .get(1)
            .is_some_and(|(t, _)| now - *t >= Duration::from_secs(1))
        {
            self.samples.pop_front();
        }
    }

    pub fn fps(&self, now: Instant) -> Option<f64> {
        let &(start, first) = self.samples.front()?;
        let &(end, last) = self.samples.back()?;
        let elapsed = end - start;
        if elapsed < Duration::from_secs(1) || now - end > Duration::from_secs(1) {
            return None;
        }
        Some(f64::from(last - first) / elapsed.as_secs_f64())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_is_independent_of_the_output_window() {
        assert_eq!(nominal(0, 1), None);
        assert_eq!(nominal(24, 0), None);
        let mut window = Window {
            source: nominal(24000, 1001),
            ..Default::default()
        };
        window.reset();
        assert_eq!(format!("{:.3}", window.source.unwrap()), "23.976");
    }

    #[test]
    fn output_rate_tracks_the_last_second_including_stalls() {
        let mut window = Window::default();
        let start = Instant::now();
        for (i, count) in [10, 22, 34, 58, 82, 82, 82].into_iter().enumerate() {
            let now = start + Duration::from_millis(500 * i as u64);
            window.sample(now, Some(count));
            assert_eq!(
                window.fps(now),
                [
                    None,
                    None,
                    Some(24.),
                    Some(36.),
                    Some(48.),
                    Some(24.),
                    Some(0.)
                ][i]
            );
        }
    }

    #[test]
    fn irregular_samples_use_elapsed_time_and_expire() {
        let mut window = Window::default();
        let start = Instant::now();
        window.sample(start, Some(10));
        window.sample(start + Duration::from_millis(540), Some(23));
        let end = start + Duration::from_millis(1125);
        window.sample(end, Some(37));
        assert_eq!(window.fps(end), Some(24.));
        assert_eq!(window.fps(end + Duration::from_secs(2)), None);
    }

    #[test]
    fn seek_pause_and_counter_restart_need_fresh_samples() {
        let mut window = Window::default();
        let start = Instant::now();
        window.sample(start, Some(0));
        let now = start + Duration::from_secs(1);
        window.sample(now, Some(48));
        window.reset();
        assert_eq!(window.fps(now), None);
        window.sample(now, Some(48));
        let now = now + Duration::from_secs(1);
        window.sample(now, Some(2));
        assert_eq!(window.fps(now), None);
        let now = now + Duration::from_secs(1);
        window.sample(now, Some(26));
        assert_eq!(window.fps(now), Some(24.));
        window.sample(now, None);
        assert_eq!(window.fps(now), None);
    }
}
