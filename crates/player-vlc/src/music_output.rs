//! VLC 3 DirectSound exposes the Windows endpoint GUID as its device ID.
//! Pass the exact ID returned by VLC back to it, never a display name.
use crate::ffi::{self, Api, Handle};
use discatelier_contracts::AppError;
use lofty::{config::ParseOptions, file::TaggedFileExt, probe::Probe, tag::ItemKey};
use std::{ffi::CString, path::Path, ptr};
use uuid::Uuid;

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub enum Gain {
    #[default]
    Off,
    Track,
    Album,
}

#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct MusicOutput {
    pub device: Option<Uuid>,
    pub gain: Gain,
}

unsafe fn list(api: &Api, player: Handle) -> Vec<(Uuid, String, String)> {
    let head = (api.libvlc_audio_output_device_enum)(player);
    let mut node = head;
    let mut entries = Vec::new();
    while !node.is_null() {
        let id = ffi::text((*node).id);
        if let Ok(guid) = Uuid::parse_str(&id) {
            entries.push((guid, id, ffi::text((*node).description)));
        }
        node = (*node).next;
    }
    if !head.is_null() {
        (api.libvlc_audio_output_device_list_release)(head);
    }
    entries
}

pub fn devices(path: &Path) -> Result<Vec<(Uuid, String)>, AppError> {
    let api = Api::load(path)?;
    let args = [
        c"--ignore-config".as_ptr(),
        c"--no-media-library".as_ptr(),
        c"--aout=directsound".as_ptr(),
    ];
    unsafe {
        let instance = (api.libvlc_new)(args.len() as i32, args.as_ptr());
        if instance.is_null() {
            return Err(ffi::error("无法初始化 VLC 音频输出。"));
        }
        let player = (api.libvlc_media_player_new)(instance);
        (api.libvlc_release)(instance);
        if player.is_null() {
            return Err(ffi::error("无法枚举 VLC 音频设备。"));
        }
        let items = list(&api, player);
        (api.libvlc_media_player_release)(player);
        Ok(items.into_iter().map(|(id, _, name)| (id, name)).collect())
    }
}

// VLC 3 can omit ReplayGain metadata on FLAC. Its default is applied only
// when the decoder has no gain, so files it does recognize are never boosted twice.
fn local_gain(location: &str, mode: Gain) -> Option<f64> {
    use ItemKey::{
        ReplayGainAlbumGain, ReplayGainAlbumPeak, ReplayGainTrackGain, ReplayGainTrackPeak,
    };
    let path = url::Url::parse(location).ok()?.to_file_path().ok()?;
    let file = Probe::open(path)
        .ok()?
        .options(
            ParseOptions::new()
                .read_properties(false)
                .read_cover_art(false),
        )
        .read()
        .ok()?;
    let track = (ReplayGainTrackGain, ReplayGainTrackPeak);
    let album = (ReplayGainAlbumGain, ReplayGainAlbumPeak);
    let order = match mode {
        Gain::Off => return None,
        Gain::Track => [track, album],
        Gain::Album => [album, track],
    };
    for (gain, peak) in order {
        for tag in file.tags() {
            if let Some(db) = tag
                .get_string(gain)
                .and_then(|v| gain_db(v, tag.get_string(peak)))
            {
                return Some(db);
            }
        }
    }
    None
}

fn gain_db(value: &str, peak: Option<&str>) -> Option<f64> {
    let raw = value.trim();
    let db = raw
        .strip_suffix("dB")
        .unwrap_or(raw)
        .trim()
        .parse::<f64>()
        .ok()?;
    if !db.is_finite() {
        return None;
    }
    let peak = peak
        .and_then(|p| p.trim().parse::<f64>().ok())
        .filter(|p| p.is_finite() && *p > 0.0)
        .unwrap_or(1.0);
    Some(db.min(-20.0 * peak.log10()).clamp(-60., 20.))
}

impl MusicOutput {
    pub(crate) fn configure(self, options: &mut Vec<CString>, location: &str) {
        let mode = match self.gain {
            Gain::Off => return,
            Gain::Track => c"--audio-replay-gain-mode=track",
            Gain::Album => c"--audio-replay-gain-mode=album",
        };
        let fallback = local_gain(location, self.gain).unwrap_or(0.0);
        options.extend([
            mode.to_owned(),
            CString::new(format!("--audio-replay-gain-default={fallback:.6}")).unwrap(),
            c"--audio-replay-gain-preamp=0".to_owned(),
            c"--audio-replay-gain-peak-protection".to_owned(),
        ]);
    }

    pub(crate) unsafe fn select(self, api: &Api, player: Handle) -> Result<(), AppError> {
        let Some(device) = self.device else {
            return Ok(());
        };
        let (_, id, _) = list(api, player)
            .into_iter()
            .find(|(guid, _, _)| *guid == device)
            .ok_or_else(|| ffi::error("所选音频设备已断开，请重新选择。"))?;
        let id = CString::new(id).map_err(|_| ffi::error("音频设备标识无效。"))?;
        (api.libvlc_audio_output_device_set)(player, ptr::null(), id.as_ptr());
        let selected = (api.libvlc_audio_output_device_get)(player);
        let actual = ffi::text(selected);
        if !selected.is_null() {
            (api.libvlc_free)(selected.cast());
        }
        if actual.as_bytes() != id.as_bytes() {
            return Err(ffi::error("VLC 未能切换到所选音频设备。"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replay_gain_handles_missing_peak_and_invalid_values() {
        assert_eq!(gain_db("-6.00 dB", None), Some(-6.));
        assert_eq!(gain_db("NaN", None), None);
        assert_eq!(gain_db("bad dB", Some("0.3")), None);
        assert_eq!(gain_db("+5 dB", None), Some(0.));
        assert_eq!(gain_db("+5 dB", Some("0.5")), Some(5.));
        assert!(gain_db("+5 dB", Some("0.9")).unwrap() < 1.);
    }

    #[test]
    #[ignore = "requires bundled VLC and a short silent WAV"]
    fn final_track_stays_ended() {
        use discatelier_contracts::{PlaybackPhase, PlaybackSource};
        use std::{
            sync::Arc,
            time::{Duration, Instant},
        };
        let location = std::env::var("DISCATELIER_TEST_SILENCE").unwrap();
        let session = crate::VlcSession::start_with_output(
            std::env::var_os("DISCATELIER_TEST_VLC").unwrap().into(),
            0,
            PlaybackSource {
                playlist: format!("local:{location}"),
                media_token: "local-audio".into(),
                label: "last".into(),
                mount_point: "test".into(),
            },
            None,
            0.,
            Arc::new(|_| Ok(())),
            None,
            MusicOutput::default(),
        )
        .unwrap();
        let start = Instant::now();
        let mut playing = false;
        loop {
            let s = session.snapshot().unwrap();
            playing |= s.phase == PlaybackPhase::Playing;
            if !s.phase.active() {
                assert!(playing);
                assert_eq!(s.phase, PlaybackPhase::Ended, "{:?}", s.error);
                std::thread::sleep(Duration::from_millis(500));
                let after = session.snapshot().unwrap();
                assert_eq!(after.session_id, s.session_id);
                assert_eq!(after.phase, PlaybackPhase::Ended);
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    #[test]
    #[ignore = "requires bundled VLC, tagged FLAC, silent WAV and a test output"]
    fn real_vlc_music_output() {
        use crate::VlcSession;
        use discatelier_contracts::{PlaybackControl, PlaybackPhase, PlaybackSource};
        use std::{
            path::PathBuf,
            sync::Arc,
            time::{Duration, Instant},
        };
        let vlc = PathBuf::from(std::env::var_os("DISCATELIER_TEST_VLC").unwrap());
        let file = PathBuf::from(std::env::var_os("DISCATELIER_TEST_FLAC").unwrap());
        let uri = url::Url::from_file_path(file).unwrap();
        assert_eq!(local_gain(uri.as_str(), Gain::Track), Some(-6.0));
        assert_eq!(local_gain(uri.as_str(), Gain::Album), Some(-3.0));
        let device =
            Uuid::parse_str(&std::env::var("DISCATELIER_TEST_VLC_DEVICE").unwrap()).unwrap();
        let outputs = devices(&vlc).unwrap();
        assert!(outputs.iter().any(|(id, _)| *id == device));
        let file = std::env::var("DISCATELIER_TEST_SILENCE").unwrap();
        let source = PlaybackSource {
            playlist: format!("local:{file}"),
            media_token: "local-audio".into(),
            label: "test".into(),
            mount_point: "test".into(),
        };
        let session = VlcSession::start_with_output(
            vlc,
            0,
            source,
            None,
            0.,
            Arc::new(|_| Ok(())),
            None,
            MusicOutput {
                device: Some(device),
                gain: Gain::Track,
            },
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let s = session.snapshot().unwrap();
            assert!(
                s.phase.active() && Instant::now() < deadline,
                "{:?}",
                s.error
            );
            if s.phase == PlaybackPhase::Playing && s.seekable && s.duration_seconds.is_some() {
                for enabled in [true, false] {
                    session
                        .control(
                            &s.session_id,
                            PlaybackControl::Equalizer {
                                enabled,
                                preamp: -3.,
                                bands: vec![2.; 10],
                            },
                        )
                        .unwrap();
                }
                session
                    .control(&s.session_id, PlaybackControl::Seek { seconds: 4.0 })
                    .unwrap();
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        while session.snapshot().unwrap().position_seconds < 4.0 {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(25));
        }
        println!(
            "VLC devices={} EQ on/off, seek to 4s, gain tags OK",
            outputs.len()
        );
    }
}
