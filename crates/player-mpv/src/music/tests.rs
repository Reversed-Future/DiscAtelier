use super::*;
use std::time::Instant;

#[test]
fn output_defaults_keep_existing_playback_and_validate_endpoints() {
    let output = Output::default();
    assert_eq!(
        serde_json::to_value(&output).unwrap(),
        serde_json::json!({"gapless":false,"exclusive":false,"replayGain":"no","device":"auto"})
    );
    assert!(Output {
        device: "openal".into(),
        ..output.clone()
    }
    .validate()
    .is_err());
    assert!(Output {
        device: "wasapi/{not-a-guid}".into(),
        ..output
    }
    .validate()
    .is_err());
}

#[test]
#[ignore = "requires the bundled Windows player and a silent audio fixture"]
fn real_output() {
    let exe = PathBuf::from(std::env::var_os("DISCATELIER_TEST_MPV").unwrap());
    let location = std::env::var("DISCATELIER_TEST_TRACK").unwrap();
    let track = |label: &str| Track {
        source: PlaybackSource {
            mount_point: "test".into(),
            media_token: "local-audio".into(),
            playlist: format!("local:{location}"),
            label: label.into(),
        },
        location: location.clone(),
    };
    let devices = devices(&exe).unwrap();
    println!("{} WASAPI endpoints", devices.len());
    let device = std::env::var("DISCATELIER_TEST_OUTPUT").unwrap_or_else(|_| "auto".into());
    let exclusive = std::env::var_os("DISCATELIER_TEST_EXCLUSIVE").is_some();
    let output = Output {
        device,
        gapless: true,
        exclusive,
        replay_gain: output::Gain::Track,
    };
    let history = Arc::new(Mutex::new(Vec::new()));
    let log = history.clone();
    let start = Instant::now();
    let eq = PlaybackControl::Equalizer {
        enabled: true,
        preamp: -2.,
        bands: vec![1.; 10],
    };
    let mut music = MusicSession::start(
        exe,
        output,
        track("first"),
        0.,
        0,
        eq,
        Arc::new(move |s| {
            log.lock()
                .unwrap()
                .push((s.title.clone(), s.phase.clone(), start.elapsed()));
            Ok(())
        }),
    )
    .unwrap();
    let id = music.snapshot().unwrap().session_id;
    let rev = music.reset_next(&id, 1).unwrap().unwrap();
    music.prepare(&id, rev, track("stale")).unwrap();
    let new_rev = music.reset_next(&id, 3).unwrap().unwrap();
    assert_eq!(music.reset_next(&id, 2).unwrap(), None);
    music.prepare(&id, rev, track("late")).unwrap();
    music.prepare(&id, new_rev, track("second")).unwrap();
    let mut sought = false;
    loop {
        let s = music.snapshot().unwrap();
        if !sought && s.title == "second" && s.phase == PlaybackPhase::Playing {
            // A switch to play-once at the tail cancels even a queued wraparound.
            if !exclusive {
                let wrap = music.reset_next(&s.session_id, 4).unwrap().unwrap();
                music.prepare(&s.session_id, wrap, track("wrap")).unwrap();
                music.reset_next(&s.session_id, 5).unwrap().unwrap();
                music.prepare(&s.session_id, wrap, track("late")).unwrap();
            }
            // Both tracks are the same file: neither duration nor seekability changes.
            music
                .control(&s.session_id, PlaybackControl::Pause { paused: true })
                .unwrap();
            let duration = s.duration_seconds.expect("second track duration");
            assert!(s.seekable, "second track lost seekability");
            let target = duration * 0.5;
            music
                .control(&s.session_id, PlaybackControl::Seek { seconds: target })
                .unwrap();
            let deadline = Instant::now() + Duration::from_secs(2);
            loop {
                let at = music.snapshot().unwrap();
                assert_eq!(at.session_id, s.session_id);
                if at.paused && !at.seeking && (at.position_seconds - target).abs() < 0.05 {
                    println!("second track seek: {} / {duration}", at.position_seconds);
                    break;
                }
                assert!(
                    Instant::now() < deadline,
                    "seek failed at {}",
                    at.position_seconds
                );
                thread::sleep(Duration::from_millis(10));
            }
            music
                .control(&s.session_id, PlaybackControl::Pause { paused: false })
                .unwrap();
            for enabled in [false, true] {
                music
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
            sought = true;
        }
        if !s.phase.active() || start.elapsed() > Duration::from_secs(12) {
            let rows = history.lock().unwrap();
            println!("{rows:?}");
            assert_eq!(s.phase, PlaybackPhase::Ended, "{:?}", s.error);
            assert_eq!(s.title, "second");
            assert!(sought);
            assert_ne!(s.session_id, id);
            assert!(rows
                .iter()
                .any(|(name, p, _)| name == "first" && p == &PlaybackPhase::Ended));
            assert!(!rows
                .iter()
                .any(|(name, _, _)| name == "late" || name == "stale" || name == "wrap"));
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
}
