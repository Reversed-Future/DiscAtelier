//! Isolated, windowed libVLC session with an in-memory checkpoint. No Tauri
//! setup, collection access or writes to playback history.
#[cfg(all(windows, feature = "rife-preview"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    use discatelier_contracts::{PlaybackControl as Control, PlaybackSource};
    use discatelier_player_vlc::interpolation::{configure, metrics};
    use discatelier_player_vlc::VlcSession;
    use std::{
        env, ptr,
        sync::Arc,
        thread,
        time::{Duration, Instant},
    };
    use windows_sys::{core::w, Win32::UI::WindowsAndMessaging::*};
    let root = env::current_exe()?.parent().unwrap().to_owned();
    let path =
        std::path::PathBuf::from(env::var_os("DISCATELIER_PROBE_FILE").ok_or("missing file")?);
    let owner = unsafe {
        CreateWindowExW(
            0,
            w!("STATIC"),
            w!("DiscAtelier playback probe"),
            WS_POPUP,
            0,
            0,
            1920,
            1080,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        )
    };
    if owner.is_null() {
        return Err(std::io::Error::last_os_error().into());
    }
    let hwnd = owner as usize;
    let run = thread::spawn(
        move || -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
            let animation = (900 << 12) | (2 << 8) | (1 << 6) | 63;
            let rates = env::var_os("DISCATELIER_RATE_TEST").is_some();
            let preload = rates || env::var_os("DISCATELIER_PREFILL_TEST").is_some();
            configure(&root, if preload { animation & !1 } else { animation });
            let external = env::var_os("DISCATELIER_EXTERNAL_VLC_TEST");
            let bundled = root.join("vlc").join("libvlc.dll");
            let mut session = VlcSession::start_local(
                external.clone().map(Into::into).unwrap_or_else(|| bundled.clone()),
                hwnd,
                PlaybackSource {
                    mount_point: "probe".into(),
                    media_token: "local-video".into(),
                    playlist: format!("local:{}", path.display()),
                    label: "RIFE probe".into(),
                },
                0.0,
                Arc::new(|_| Ok(())),
            )?;
            let id = session.snapshot()?.session_id;
            let timeout = Instant::now();
            while !session.snapshot()?.seekable || session.snapshot()?.duration_seconds.is_none() {
                let state = session.snapshot()?;
                if !state.phase.active() {
                    return Err(state
                        .error
                        .unwrap_or_else(|| format!("{:?}", state.phase))
                        .into());
                }
                if timeout.elapsed().as_secs() > 60 {
                    return Err("not seekable".into());
                }
                thread::sleep(Duration::from_millis(50));
            }
            session.control(&id, Control::Volume { volume: 0 })?;
            // Record the actual media clock during interpolation for subtitle regression tests.
            if env::var_os("DISCATELIER_CAPTION_CLOCK_TEST").is_some() {
                let since = Instant::now();
                let mut previous = 0.;
                while since.elapsed().as_secs() < 65 {
                    let state = session.snapshot()?;
                    let pos = state.position_seconds;
                    if pos != previous {
                        println!("clock {} {pos:.4} {:?}", since.elapsed().as_millis(), metrics());
                        assert!(pos >= previous);
                        previous = pos;
                    }
                    if pos >= 40. { break; }
                    thread::sleep(Duration::from_millis(20));
                }
                assert!(previous >= 40. && metrics()[1] > 0);
                session.control(&id, Control::Stop)?;
                return Ok(());
            }
            if external.is_some() {
                session.control(&id, Control::Seek { seconds: 4.0 })?;
                thread::sleep(Duration::from_millis(950));
                let paused = env::var_os("DISCATELIER_SWITCH_PAUSED").is_some();
                if paused {
                    session.control(&id, Control::Pause { paused })?;
                    thread::sleep(Duration::from_millis(400));
                }
                let before = session.snapshot()?;
                assert!(session.switch_local_engine("stale", &bundled).is_err());
                session.switch_local_engine(&id, &bundled)?;
                thread::sleep(Duration::from_millis(950));
                let after = session.snapshot()?;
                println!("switch {} -> {} paused={} metrics={:?}", before.position_seconds, after.position_seconds, after.paused, metrics());
                assert_eq!(after.session_id, id);
                assert_eq!(after.paused, paused);
                assert!(before.position_seconds > 3.0 && (after.position_seconds-before.position_seconds).abs() < 1.6);
                assert!(after.watched_seconds >= before.watched_seconds);
                if paused { session.control(&id, Control::Pause {paused:false})?; }
                let ready = Instant::now();
                while metrics()[1] == 0 && ready.elapsed() < Duration::from_secs(18) {
                    thread::sleep(Duration::from_millis(100));
                }
                println!("metrics={:?}", metrics());
                assert!(metrics()[1]>0);
                return Ok(());
            }
            let start = Instant::now();
            let mut last = 0;
            let mut paused_at = None;
            println!("pid {}", std::process::id());
            if rates {
                use discatelier_contracts::PlaybackPhase;
                use discatelier_player_vlc::interpolation::{configure_live, preload_hits};
                thread::sleep(Duration::from_millis(2600));
                let native = env::var_os("DISCATELIER_NATIVE_QHD_TEST").is_some();
                let height = if native { 1440 } else { 720 };
                for (code, target) in [(5, 30), (6, 60), (7, 120)] {
                    if native && target == 120 { break; }
                    let start = Instant::now();
                    configure_live(&root, (height << 12) | (code << 8) | 1, &id);
                    let mut loading = false;
                    let mut resumed = None;
                    let mut hits = 0;
                    let before = metrics()[1];
                    while start.elapsed().as_secs() < 16 {
                        thread::sleep(Duration::from_millis(100));
                        let phase = session.snapshot()?.phase;
                        loading |= phase == PlaybackPhase::Buffering && session.snapshot()?.paused;
                        hits = hits.max(preload_hits());
                        if loading && phase == PlaybackPhase::Playing {
                            let since = resumed.get_or_insert_with(Instant::now);
                            if since.elapsed().as_millis() > 2300 && metrics()[0] & 255 == 2 {
                                break;
                            }
                        }
                    }
                    let stats = metrics();
                    println!("target={target} wait={:?} source={:?} display={:?} stats={stats:?} before={before} hits={hits}",
                        resumed.map(|t|t-start),session.source_fps(&id),session.display_fps(&id));
                    assert!(session
                        .source_fps(&id)
                        .is_some_and(|fps| (fps - 24.).abs() < 0.001));
                    assert_eq!(stats[0] >> 12, height);
                    assert!(resumed.is_some() && stats[1] > before && (stats[0] >> 8) & 7 == code);
                }
                session.control(&id, Control::Stop)?;
                return Ok(());
            }
            if preload {
                use discatelier_player_vlc::interpolation::{configure_live, preload_hits};
                session.control(&id, Control::Seek { seconds: 130. })?;
                thread::sleep(Duration::from_secs(2));
                let fixed = (1080 << 12) | (6 << 8) | (1 << 6) | 61;
                configure_live(&root, fixed, &id);
                let mut hits = 0;
                let mut buffering = false;
                let mut resumed = false;
                for _ in 0..85 {
                    thread::sleep(Duration::from_millis(200));
                    let s = session.snapshot()?;
                    let hit = preload_hits();
                    hits = hits.max(hit);
                    println!(
                        "{:.2} {:?} {:.3} hits={} {:?} {:?}",
                        start.elapsed().as_secs_f64(),
                        s.phase,
                        s.position_seconds,
                        hit,
                        metrics(),
                        session.display_fps(&id)
                    );
                    buffering |= s.phase == discatelier_contracts::PlaybackPhase::Buffering;
                    if buffering && s.phase == discatelier_contracts::PlaybackPhase::Playing {
                        resumed = true;
                        if hits > 0 && s.position_seconds > 135. {
                            break;
                        }
                    }
                }
                assert!(
                    buffering && resumed && hits > 0,
                    "preroll did not supply cached frames"
                );
                configure_live(&root, animation, &id);
                thread::sleep(Duration::from_millis(500));
                let warm = Instant::now();
                configure_live(&root, fixed, &id);
                let mut saw_loading = false;
                let mut warm_hits = 0;
                for _ in 0..70 {
                    thread::sleep(Duration::from_millis(100));
                    let snapshot = session.snapshot()?;
                    saw_loading |=
                        snapshot.phase == discatelier_contracts::PlaybackPhase::Buffering;
                    if saw_loading
                        && snapshot.phase == discatelier_contracts::PlaybackPhase::Playing
                    {
                        println!("warm resume {:.3}s", warm.elapsed().as_secs_f64());
                        for _ in 0..14 {
                            thread::sleep(Duration::from_millis(100));
                            warm_hits = warm_hits.max(preload_hits());
                        }
                        break;
                    }
                }
                println!("warm hits {warm_hits}");
                assert!(saw_loading && warm_hits > 0);
                session.control(&id, Control::Pause { paused: true })?;
                thread::sleep(Duration::from_millis(300));
                let position = session.snapshot()?.position_seconds;
                configure_live(&root, animation, &id);
                configure_live(&root, fixed, &id);
                thread::sleep(Duration::from_millis(600));
                configure_live(&root, animation & !1, &id);
                thread::sleep(Duration::from_millis(700));
                let s = session.snapshot()?;
                assert!(s.paused && (position - s.position_seconds).abs() < 0.05);
                println!("cancelled while paused at {:.3}", s.position_seconds);
                session.control(&id, Control::Pause { paused: false })?;
                thread::sleep(Duration::from_millis(450));
                configure_live(&root, fixed, &id);
                thread::sleep(Duration::from_millis(500));
                configure_live(&root, animation, &id);
                thread::sleep(Duration::from_millis(900));
                assert!(!session.snapshot()?.paused);
                println!("rapid change resumed");
                session.control(&id, Control::Stop)?;
                return Ok(());
            }
            while start.elapsed().as_secs() < 45 {
                let now = start.elapsed().as_secs();
                if now > last {
                    last = now;
                    let s = session.snapshot()?;
                    println!(
                        "{} {:?} {:.3} {} {}",
                        now,
                        s.phase,
                        s.position_seconds,
                        s.volume,
                        s.audio_tracks.len()
                    );
                    if !s.phase.active() {
                        return Err("playback ended early".into());
                    }
                    let [word, generated, missed, protected, micros] = metrics();
                    let fps = session.display_fps(&id);
                    println!("display_fps={fps:?}");
                    assert_eq!(session.display_fps("another-session"), None);
                    println!("phase={} height={} factor={} generated={generated} late={missed} protected={protected} us={micros}",
                            word & 255, word >> 12, (word >> 8) & 7);
                    match now {
                        12 => {
                            assert!(fps.is_some_and(|rate| rate > 0.));
                            assert!(generated > 0);
                            configure(&root, animation & !1);
                        }
                        14 => {
                            assert_eq!(word & 255, 0);
                            configure(&root, (720 << 12) | (4 << 8) | (2 << 6) | 61);
                        }
                        18 => {
                            assert_eq!((word >> 8) & 7, 4);
                            configure(&root, (720 << 12) | (3 << 8) | (3 << 6) | 63);
                        }
                        26 => {
                            for _ in 0..20 {
                                configure(&root, animation & !1);
                                thread::sleep(Duration::from_millis(15));
                                configure(&root, animation);
                                thread::sleep(Duration::from_millis(15));
                            }
                            configure(&root, animation & !(3 << 6));
                        }
                        9 => session.control(&id, Control::Seek { seconds: 120. })?,
                        19 => session.control(&id, Control::Pause { paused: true })?,
                        21 => {
                            assert!(s.paused);
                            assert_eq!(fps, None);
                            paused_at = Some(s.position_seconds);
                        }
                        23 => {
                            assert!(
                                s.paused && (s.position_seconds - paused_at.unwrap()).abs() < 0.05
                            );
                            session.control(&id, Control::Pause { paused: false })?;
                        }
                        28 => session.control(&id, Control::Seek { seconds: 540. })?,
                        31 => session.control(&id, Control::Seek { seconds: 1240. })?,
                        40 => assert!(s.position_seconds > 1242. && !s.paused),
                        _ => {}
                    }
                }
                thread::sleep(Duration::from_millis(5));
            }
            session.control(&id, Control::Stop)?;
            drop(session);
            Ok(())
        },
    );
    while !run.is_finished() {
        unsafe {
            let mut msg = std::mem::zeroed();
            while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        thread::sleep(Duration::from_millis(5));
    }
    run.join()
        .expect("probe thread")
        .map_err(|e| e.to_string())?;
    unsafe {
        DestroyWindow(owner);
    }
    println!("stopped");
    Ok(())
}

#[cfg(not(all(windows, feature = "rife-preview")))]
fn main() {}
