//! Stage a new decoder while the existing song remains audible.
use crate::{playback::PlaybackState, playback_backend::PlaybackSession};
use discatelier_contracts::{
    AppError, PlaybackControl, PlaybackPhase, PlaybackSnapshot, PlaybackSource,
};
use discatelier_player_vlc::{Checkpoint, VlcSession};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

fn changed() -> AppError {
    AppError::new("player", "当前曲目或播放状态已改变，请重新切换。")
}

fn playing(
    session: Option<&PlaybackSession>,
    id: Option<&str>,
) -> Result<PlaybackSnapshot, AppError> {
    let snapshot = session.ok_or_else(changed)?.snapshot()?;
    if Some(snapshot.session_id.as_str()) != id
        || snapshot.seeking
        || !matches!(
            snapshot.phase,
            PlaybackPhase::Playing | PlaybackPhase::Paused
        )
    {
        return Err(changed());
    }
    Ok(snapshot)
}

pub fn switch(
    player: &PlaybackState,
    id: Option<String>,
    vlc: PathBuf,
    window: usize,
    source: PlaybackSource,
    url: Option<String>,
    checkpoint: Checkpoint,
    directory: &Path,
) -> Result<PlaybackSnapshot, AppError> {
    let lock = || player.lock().map_err(|_| changed());
    let prior = playing(lock()?.as_ref(), id.as_deref())?;
    if !(url.is_some() && prior.source.media_token == "local-audio"
        || url.is_none() && prior.source.playlist.starts_with("netease-song:"))
    {
        return Err(changed());
    }
    transfer(
        player, vlc, window, source, url, checkpoint, directory, prior,
    )
}

fn transfer(
    player: &PlaybackState,
    vlc: PathBuf,
    window: usize,
    source: PlaybackSource,
    url: Option<String>,
    checkpoint: Checkpoint,
    directory: &Path,
    prior: PlaybackSnapshot,
) -> Result<PlaybackSnapshot, AppError> {
    let lock = || player.lock().map_err(|_| changed());
    // A failed or superseded preload must not leave a phantom history item.
    let committed = Arc::new(AtomicBool::new(false));
    let ready = committed.clone();
    let record = checkpoint.clone();
    let output = match lock()?.as_ref() {
        Some(PlaybackSession::Vlc(session)) => session.music_output(),
        _ => return Err(changed()),
    };
    let staged = PlaybackSession::Vlc(VlcSession::start_with_output(
        vlc,
        window,
        source,
        url,
        prior.position_seconds,
        Arc::new(move |s| {
            if ready.load(Ordering::Acquire) {
                record(s)
            } else {
                Ok(())
            }
        }),
        Some(&prior),
        output,
    )?);
    let started = Instant::now();
    let mut corrected = None;
    let mut configured = false;
    loop {
        if started.elapsed() > Duration::from_secs(12) {
            return Err(AppError::new("player", "新音源未能同步，已保留原音源。"));
        }
        std::thread::sleep(Duration::from_millis(25));
        let next = staged.snapshot()?;
        if !next.phase.active() || matches!(next.phase, PlaybackPhase::Stopping) {
            return Err(AppError::new("player", "新音源读取失败，已保留原音源。"));
        }
        if !matches!(next.phase, PlaybackPhase::Playing | PlaybackPhase::Paused) {
            continue;
        }
        if !configured {
            if let Ok(eq) = crate::equalizer::read(directory) {
                let _ = crate::equalizer::apply(&staged, &next, &eq);
            }
            configured = true;
            continue;
        }
        let mut current = lock()?;
        let old = playing(current.as_ref(), Some(&prior.session_id))?;
        if prior.paused != old.paused || prior.rate != old.rate {
            return Err(changed());
        }
        if next.paused != old.paused {
            continue;
        }
        if (old.position_seconds - next.position_seconds).abs() > 0.18 {
            drop(current);
            if next.seekable
                && corrected.is_none_or(|t: Instant| t.elapsed() >= Duration::from_millis(850))
            {
                staged.control(
                    &next.session_id,
                    PlaybackControl::Seek {
                        seconds: old.position_seconds,
                    },
                )?;
                corrected = Some(Instant::now());
            }
            continue;
        }
        let outgoing = current.as_ref().ok_or_else(changed)?;
        let volume = PlaybackControl::Volume { volume: old.volume };
        outgoing.control(&old.session_id, PlaybackControl::Volume { volume: 0 })?;
        let result = staged
            .control(&next.session_id, volume)
            .and_then(|_| staged.snapshot())
            .and_then(|s| {
                checkpoint(&s)?;
                Ok(s)
            });
        if result.is_err() {
            let _ = outgoing.control(
                &old.session_id,
                PlaybackControl::Volume { volume: old.volume },
            );
            return result;
        }
        committed.store(true, Ordering::Release);
        let retired = current.replace(staged);
        drop(current);
        drop(retired);
        return result;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "Requires explicit libVLC and a silent, seekable audio fixture"]
    fn handoff_with_real_decoders() {
        let vlc = PathBuf::from(std::env::var_os("DISCATELIER_TEST_VLC").unwrap());
        let path = std::env::var("DISCATELIER_TEST_SILENCE").unwrap();
        let source = PlaybackSource {
            playlist: format!("local:{path}"),
            media_token: "local-audio".into(),
            label: "silence".into(),
            mount_point: "test".into(),
        };
        let checkpoint: Checkpoint = Arc::new(|_| Ok(()));
        let session =
            VlcSession::start_local(vlc.clone(), 0, source.clone(), 4.0, checkpoint.clone())
                .unwrap();
        let state = Arc::new(std::sync::Mutex::new(Some(PlaybackSession::Vlc(session))));
        let current = || state.lock().unwrap().as_ref().unwrap().snapshot().unwrap();
        let start = Instant::now();
        while current().position_seconds < 4.0 {
            assert!(
                start.elapsed() < Duration::from_secs(6),
                "{:?}",
                current().error
            );
            std::thread::sleep(Duration::from_millis(50));
        }
        let control = |command| {
            let id = current().session_id;
            state
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .control(&id, command)
                .unwrap();
        };
        control(PlaybackControl::Volume { volume: 37 });
        for paused in [false, true] {
            if paused {
                control(PlaybackControl::Pause { paused });
                // Let libVLC acknowledge the asynchronous fade and pause.
                std::thread::sleep(Duration::from_millis(350));
                assert!(current().paused);
            }
            let prior = current();
            let before = Instant::now();
            let next = transfer(
                &state,
                vlc.clone(),
                0,
                source.clone(),
                None,
                checkpoint.clone(),
                vlc.parent().unwrap(),
                prior.clone(),
            )
            .unwrap();
            eprintln!(
                "paused={paused} position={} -> {} elapsed={:?} volume={}",
                prior.position_seconds,
                next.position_seconds,
                before.elapsed(),
                next.volume
            );
            assert_ne!(next.session_id, prior.session_id);
            assert_eq!(next.volume, 37);
            assert_eq!(next.paused, paused);
            assert!(next.position_seconds >= prior.position_seconds - 0.18);
            if paused {
                assert!((next.position_seconds - prior.position_seconds).abs() <= 0.18);
            }
        }
    }
}
