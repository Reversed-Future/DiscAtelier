use crate::{ffi, player::Player, title_resume::{Step, TitleResume}, Checkpoint, Request};
use discatelier_application::PlaybackProgress;
use discatelier_contracts::*;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct Start {
    pub music_output: crate::music_output::MusicOutput,
    pub path: PathBuf,
    pub location: String,
    pub window: usize,
    pub seconds: f64,
    pub title: Option<i32>,
    pub track: Option<u8>,
    pub dvd: bool,
    pub bluray_menu: bool,
    pub bluray_direct: bool,
    pub playlist_duration: Option<f64>,
    pub read_ahead: bool,
    pub silent: bool,
}
struct Publication {
    shared: Arc<Mutex<PlaybackSnapshot>>,
    checkpoint: Checkpoint,
    bookmark: Option<PlaybackSnapshot>,
    awaiting_resume: bool,
}
impl Publication {
    fn publish(&mut self, snapshot: &mut PlaybackSnapshot, save: bool) {
        snapshot.updated_at = chrono::Utc::now().to_rfc3339();
        if !self.awaiting_resume
            && !snapshot.dvd_menu
            && snapshot.dvd_title.is_some()
            && snapshot.position_seconds > 0.0
            && snapshot.phase != PlaybackPhase::Loading
        {
            self.bookmark = Some(snapshot.clone());
        }
        if save && (!self.awaiting_resume || !snapshot.phase.active()) {
            let mut record = snapshot.clone();
            // Returning to a menu must not overwrite the last title's resume point.
            if self.awaiting_resume {
                // An unsuccessful seek ends the attempt without replacing the previous bookmark.
                record.dvd_title = None;
                record.position_seconds = 0.0;
                record.watched_seconds = 0.0;
                record.completed = false;
            } else if snapshot.dvd_menu || (snapshot.dvd_title.is_some() && snapshot.position_seconds == 0.0) {
                if let Some(bookmark) = &self.bookmark {
                    record.title = bookmark.title.clone();
                    record.dvd_title = bookmark.dvd_title;
                    record.position_seconds = bookmark.position_seconds;
                    record.duration_seconds = bookmark.duration_seconds;
                    record.selected_audio = bookmark.selected_audio;
                }
            }
            if let Err(error) = (self.checkpoint)(&record) {
                snapshot.error = Some(error.message);
            }
        }
        if let Ok(mut shared) = self.shared.lock() {
            *shared = snapshot.clone();
        }
    }
}
pub fn run(
    start: Start,
    mut snapshot: PlaybackSnapshot,
    shared: Arc<Mutex<PlaybackSnapshot>>,
    receiver: mpsc::Receiver<Request>,
    checkpoint: Checkpoint,
    cancelled: Arc<AtomicBool>,
    restore_engine: bool,
    #[cfg(feature = "rife-preview")] frames: Arc<Mutex<crate::frame_rate::Window>>,
) {
    let mut publication = Publication {
        shared,
        checkpoint,
        bookmark: None,
        awaiting_resume: start.title.is_some() || (start.seconds > 0.0 && !restore_engine),
    };
    let result = Player::open(
        &start.path,
        &start.location,
        start.music_output,
        start.read_ahead,
        start.window,
        start.track,
        start.bluray_menu,
        start.bluray_direct.then_some(&snapshot.source),
        start.silent,
        false,
        (start.dvd || start.bluray_menu || start.bluray_direct || snapshot.source.media_token == "local-video")
            .then_some(snapshot.session_id.as_str()),
        restore_engine.then_some(&snapshot),
    )
    .and_then(|player| {
        let result = playing(
            &player,
            &start,
            &mut snapshot,
            &mut publication,
            receiver,
            &cancelled,
            restore_engine,
            #[cfg(feature = "rife-preview")]
            &frames,
        );
        let phase = snapshot.phase.clone();
        snapshot.phase = PlaybackPhase::Stopping;
        publication.publish(&mut snapshot, true);
        // Blocking libVLC stop/release runs here, never on the UI thread.
        drop(player);
        snapshot.phase = phase;
        result
    });
    if cancelled.load(Ordering::Acquire) {
        snapshot.phase = PlaybackPhase::Stopped;
    } else if let Err(error) = result {
        snapshot.phase = PlaybackPhase::Failed;
        snapshot.error = Some(if start.bluray_menu {
            format!(
                "{} VLC 日志：{}",
                error.message,
                crate::menu_log_path().display()
            )
        } else {
            error.message
        });
    } else if snapshot.phase.active() {
        snapshot.phase = PlaybackPhase::Stopped;
    }
    publication.publish(&mut snapshot, true);
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MenuExit {
    /// The restarted input is still settling; do not count it as another exit.
    Starting,
    /// Early menu exit: reopen the disc menu.
    Reopen,
    /// The bounded retries are exhausted.
    Fail,
    /// A title or a long-running menu ended normally; never loop a movie.
    Normal,
}

fn menu_exit_action(
    menu_wanted: bool,
    menu_session: bool,
    retryable: bool,
    starting: bool,
    reopens: u32,
) -> MenuExit {
    if menu_wanted && starting {
        MenuExit::Starting
    } else if menu_wanted && retryable && reopens < 3 {
        MenuExit::Reopen
    } else if menu_wanted && menu_session && retryable {
        MenuExit::Fail
    } else {
        MenuExit::Normal
    }
}

fn playing(
    player: &Player,
    start: &Start,
    snapshot: &mut PlaybackSnapshot,
    publication: &mut Publication,
    receiver: mpsc::Receiver<Request>,
    cancelled: &AtomicBool,
    restore_engine: bool,
    #[cfg(feature = "rife-preview")] frames: &Mutex<crate::frame_rate::Window>,
) -> Result<(), AppError> {
    let api = &player.api;
    #[cfg(feature = "rife-preview")]
    let stats = api.media_stats().filter(|_| snapshot.source.media_token == "local-video");
    #[cfg(all(windows, feature = "rife-preview"))]
    let mut preroll=crate::preroll::Preroll::new(player,&snapshot.session_id);
    let handle = player.handle;
    let started = Instant::now();
    let mut saved = Instant::now();
    let mut metadata = Instant::now() - Duration::from_secs(2);
    let mut titles = Vec::new();
    let mut metadata_title = None;
    let mut progress = PlaybackProgress::default();
    let mut resume = start.title.map(|title| TitleResume::new(title, start.seconds));
    let mut loaded = false;
    let mut pending_seek = !start.dvd && start.seconds > 0.0 && !restore_engine;
    let watched_before = snapshot.watched_seconds;
    let mut restore = restore_engine.then(|| snapshot.clone());
    let music = crate::audio_fade::music(&snapshot.source) && !start.silent;
    let menu_session = start.bluray_menu || start.dvd;
    let mut menu_reopens = 0u32;
    let mut menu_started_at: Option<Instant> = None;
    // Only an early menu exit is treated as a failed launch. A movie that
    // finishes later is allowed to end normally instead of looping back.
    let mut menu_epoch = Instant::now();
    const MENU_RETRY_WINDOW: Duration = Duration::from_secs(90);
    loop {
        if cancelled.load(Ordering::Acquire) {
            return Ok(());
        }
        let previous_phase = snapshot.phase.clone();
        let previous_title = snapshot.dvd_title;
        let state = unsafe { (api.libvlc_media_player_get_state)(handle) };
        if matches!(state, 3 | 4) && snapshot.source.media_token == "local-video" {
            if let Some(capture) = &player.captions {
                if let Ok(mut chapters) = capture.chapters.lock() {
                    if chapters.is_none() && snapshot.duration_seconds.is_some() {
                        *chapters = Some(api.local_chapters(handle));
                    }
                }
            }
        }
        if state == 7 {
            return Err(ffi::error("媒体读取或解码失败，请检查来源与 VLC 安装。"));
        }
        // BD-J/HDMV menus can close their background input when Java or the
        // menu's loop ends. A one-shot "stop" is not a usable menu player, so
        // reopen the menu a bounded number of times before reporting a real
        // error instead of showing a silent "已停止".
        if state == 6 || (state == 5 && (loaded || menu_session)) {
            let menu_wanted = start.bluray_menu || (start.dvd && snapshot.dvd_menu);
            let retryable = menu_epoch.elapsed() < MENU_RETRY_WINDOW;
            let starting = menu_started_at.is_some_and(|at| at.elapsed() < Duration::from_secs(2));
            match menu_exit_action(menu_wanted, menu_session, retryable, starting, menu_reopens) {
                MenuExit::Starting => snapshot.phase = PlaybackPhase::Loading,
                MenuExit::Reopen => {
                    menu_reopens += 1;
                    loaded = false;
                    snapshot.phase = PlaybackPhase::Loading;
                    snapshot.error = None;
                    snapshot.completed = false;
                    progress.reset_sample();
                    publication.publish(snapshot, false);
                    // Released/ended input cannot always be replayed in place.
                    unsafe { (api.libvlc_media_player_stop)(handle) };
                    std::thread::sleep(Duration::from_millis(250));
                    if unsafe { (api.libvlc_media_player_play)(handle) } != 0 {
                        return Err(ffi::error("光盘菜单无法重新开始播放，请改用直接播放。"));
                    }
                    menu_started_at = Some(Instant::now());
                    menu_epoch = Instant::now();
                    continue;
                }
                MenuExit::Fail => {
                    return Err(ffi::error(
                        "光盘菜单反复结束，请改用直接播放，或检查 VLC 与 Java 运行时。",
                    ));
                }
                MenuExit::Normal => {
                    if state == 6 {
                        snapshot.completed =
                            !start.dvd && progress.completed(snapshot.duration_seconds, true);
                        snapshot.phase = PlaybackPhase::Ended;
                        return Ok(());
                    }
                    if state == 5 && loaded {
                        return Ok(());
                    }
                }
            }
        }
        loaded |= state == 3 || state == 4;
        if state == 3 || state == 4 {
            menu_started_at = None;
        }
        if !loaded && started.elapsed() > Duration::from_secs(60) {
            return Err(ffi::error("媒体读取超时。"));
        }
        let current_title = unsafe { (api.libvlc_media_player_get_title)(handle) };
        if metadata.elapsed() >= Duration::from_secs(1) || metadata_title != Some(current_title) {
            #[cfg(feature = "rife-preview")]
            if snapshot.source.media_token == "local-video" {
                let source = crate::frame_rate::source(player);
                if let Ok(mut window) = frames.lock() {
                    window.source = source;
                }
            }
            titles = player.titles_with_names();
            let (tracks, selected) = player.tracks();
            (snapshot.subtitle_tracks, snapshot.selected_subtitle) = player.subtitles();
            snapshot.audio_tracks = tracks;
            snapshot.selected_audio = selected;
            if start.dvd {
                let title = titles.iter().find(|(id, menu, _)| *id == current_title && !menu)
                    .map(|(_, _, name)| name.trim()).filter(|name| !name.is_empty());
                snapshot.title = title.unwrap_or(&snapshot.source.label).to_owned();
            }
            metadata = Instant::now();
            metadata_title = Some(current_title);
        }
        snapshot.dvd_menu = start.dvd
            && !titles
                .iter()
                .any(|(id, menu, _)| *id == current_title && !menu);
        snapshot.dvd_title = (start.dvd && !snapshot.dvd_menu && is_content_bookmark(current_title))
            .then_some(current_title);
        if snapshot.dvd_title != previous_title {
            progress.reset_sample();
        }
        let duration = unsafe { (api.libvlc_media_player_get_length)(handle) };
        snapshot.duration_seconds = start
            .playlist_duration
            .filter(|seconds| seconds.is_finite() && *seconds > 0.0)
            .or_else(|| (!snapshot.dvd_menu && duration > 0).then_some(duration as f64 / 1000.0));
        snapshot.position_seconds = if snapshot.dvd_menu {
            0.0
        } else {
            unsafe { (api.libvlc_media_player_get_time)(handle) }.max(0) as f64 / 1000.0
        };
        snapshot.seekable =
            !snapshot.dvd_menu && unsafe { (api.libvlc_media_player_is_seekable)(handle) } != 0;
        snapshot.paused = state == 4;
        if let Some(previous) = restore.as_ref() {
            // Paused music cannot advance towards the start-time on its
            // own. Once seekable, apply the exact position immediately.
            let paused_music = music && previous.paused && snapshot.seekable;
            if !loaded || (!paused_music && snapshot.position_seconds + 0.35 < previous.position_seconds
                && started.elapsed() < Duration::from_secs(5)) {
                snapshot.position_seconds = previous.position_seconds;
                snapshot.paused = previous.paused;
            } else {
                if paused_music || snapshot.position_seconds + 0.35 < previous.position_seconds {
                    player.control(PlaybackControl::Seek { seconds: previous.position_seconds }, snapshot)?;
                    snapshot.position_seconds = previous.position_seconds;
                }
                if previous.paused && !snapshot.paused {
                    player.control(PlaybackControl::Pause { paused: true }, snapshot)?;
                    snapshot.paused = true;
                }
                if previous.rate != 1.0 {
                    player.control(PlaybackControl::Rate { rate: previous.rate }, snapshot)?;
                }
                if let Some(id) = previous.selected_audio {
                    let _ = player.control(PlaybackControl::Audio { id }, snapshot);
                }
                let _ = player.control(PlaybackControl::Subtitle { id: previous.selected_subtitle.unwrap_or(-1) }, snapshot);
                restore = None;
            }
        }
        if let Some(seek) = resume.as_mut() {
            let listed = loaded && titles.iter().any(|(id, menu, _)| Some(*id) == start.title && !menu);
            match seek.step(started.elapsed(), listed, snapshot.dvd_title, snapshot.duration_seconds,
                            snapshot.position_seconds, snapshot.seekable) {
                Step::Select(title) => unsafe { (api.libvlc_media_player_set_title)(handle, title); },
                Step::Seek(seconds) => unsafe { (api.libvlc_media_player_set_time)(handle, (seconds * 1000.0) as i64); },
                Step::Ready => {
                    if snapshot.paused { unsafe { (api.libvlc_media_player_set_pause)(handle, 0); } }
                    progress.reset_sample();
                    resume = None;
                    publication.awaiting_resume = false;
                }
                Step::TimedOut => return Err(ffi::error("未能恢复光盘标题，请从原盘菜单重新播放。")),
                Step::Wait => {}
            }
        }
        if pending_seek && loaded && snapshot.seekable && snapshot.duration_seconds.is_some() {
            player.control(
                PlaybackControl::Seek {
                    seconds: start
                        .seconds
                        .min(snapshot.duration_seconds.unwrap_or(start.seconds)),
                },
                snapshot,
            )?;
            progress.reset_sample();
            pending_seek = false;
            publication.awaiting_resume = false;
        }
        if pending_seek && started.elapsed() > Duration::from_secs(60) {
            return Err(ffi::error("恢复播放位置超时，请从头播放。"));
        }
        snapshot.phase = if !loaded || resume.is_some() || pending_seek || restore.is_some() {
            PlaybackPhase::Loading
        } else if snapshot.paused {
            PlaybackPhase::Paused
        } else if state == 2 {
            PlaybackPhase::Buffering
        } else {
            PlaybackPhase::Playing
        };
        #[cfg(all(windows, feature = "rife-preview"))]
        if snapshot.source.media_token=="local-video" &&
            preroll.tick(&start.location,state,snapshot.position_seconds,snapshot.seekable) {
            snapshot.phase=PlaybackPhase::Buffering;
        }
        #[cfg(feature = "rife-preview")]
        if let Some(read) = stats {
            let count = if snapshot.phase == PlaybackPhase::Playing && !snapshot.seeking {
                crate::frame_rate::displayed(player, read)
            } else {
                None
            };
            if let Ok(mut window) = frames.lock() {
                window.sample(Instant::now(), count);
            }
        }
        progress.sample(
            snapshot.position_seconds,
            started.elapsed().as_secs_f64(),
            snapshot.phase == PlaybackPhase::Playing && !snapshot.dvd_menu,
        );
        snapshot.watched_seconds = watched_before + progress.watched();
        // DVD menus can loop or return automatically; never infer whole-disc completion.
        snapshot.completed = false;
        let save = saved.elapsed() >= Duration::from_secs(5)
            || previous_phase != snapshot.phase
            || previous_title != snapshot.dvd_title;
        publication.publish(snapshot, save);
        if save {
            saved = Instant::now();
        }
        match receiver.recv_timeout(Duration::from_millis(100)) {
            Ok(request) => {
                let volume = if let PlaybackControl::Volume { volume } = &request.control {
                    Some(*volume)
                } else {
                    None
                };
                let rate = if let PlaybackControl::Rate { rate } = &request.control {
                    Some(*rate)
                } else {
                    None
                };
                let paused = if let PlaybackControl::Pause { paused } = &request.control {
                    Some(*paused)
                } else {
                    None
                };
                let resets = matches!(
                    request.control,
                    PlaybackControl::Seek { .. }
                        | PlaybackControl::Chapter { .. }
                        | PlaybackControl::Title { .. }
                        | PlaybackControl::Rate { .. }
                        | PlaybackControl::Menu { .. }
                        | PlaybackControl::Pause { .. }
                );
                let subtitle_selection = matches!(request.control, PlaybackControl::Subtitle { .. });
                #[cfg(all(windows, feature = "rife-preview"))]
                if resets { preroll.cancel(paused.is_none()); }
                let flush_captions = matches!(request.control, PlaybackControl::Seek {..} | PlaybackControl::Title {..} | PlaybackControl::Chapter {..} | PlaybackControl::Audio {..} | PlaybackControl::Subtitle {..} | PlaybackControl::Menu {..});
                let result = if resume.is_some() {
                    Err(ffi::error("正在恢复 DVD 标题。"))
                } else {
                    match request.control {
                        PlaybackControl::Pause { paused } if music && loaded => {
                            crate::audio_fade::pause(
                                paused,
                                snapshot.paused,
                                snapshot.volume,
                                |control| player.control(control, snapshot),
                                || fade_wait(cancelled),
                            )
                        }
                        control => player.control(control, snapshot),
                    }
                };
                if result.is_ok() {
                    if subtitle_selection {
                        (snapshot.subtitle_tracks, snapshot.selected_subtitle) = player.subtitles();
                    }
                    if flush_captions { if let Some(c) = &player.captions { c.flush(); } }
                    if let Some(volume) = volume {
                        snapshot.volume = volume;
                    }
                    if let Some(rate) = rate {
                        snapshot.rate = rate;
                    }
                    if resets {
                        progress.reset_sample();
                        #[cfg(feature = "rife-preview")]
                        if let Ok(mut window) = frames.lock() {
                            window.reset();
                        }
                    }
                    if let Some(paused) = paused {
                        snapshot.paused = paused;
                        if loaded {
                            snapshot.phase = if paused {
                                PlaybackPhase::Paused
                            } else {
                                PlaybackPhase::Playing
                            };
                        }
                    }
                    publication.publish(snapshot, false);
                }
                let _ = request.reply.send(result);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

fn fade_wait(cancelled: &AtomicBool) -> Result<(), AppError> {
    if cancelled.load(Ordering::Acquire) {
        return Err(ffi::error("播放已停止。"));
    }
    std::thread::sleep(Duration::from_millis(crate::audio_fade::STEP_MS));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn menu_retry_is_bounded_and_never_loops_a_finished_movie() {
        assert_eq!(
            menu_exit_action(false, true, true, false, 0),
            MenuExit::Normal
        );
        assert_eq!(
            menu_exit_action(true, true, true, true, 3),
            MenuExit::Starting
        );
        assert_eq!(
            menu_exit_action(true, true, true, false, 0),
            MenuExit::Reopen
        );
        assert_eq!(menu_exit_action(true, true, true, false, 3), MenuExit::Fail);
        // A menu that has been running beyond the retry window, such as a
        // feature that reached its end, is allowed to stop normally.
        assert_eq!(
            menu_exit_action(true, true, false, false, 0),
            MenuExit::Normal
        );
    }

    #[test]
    fn returning_to_menu_preserves_title_position_but_updates_final_phase() {
        let records = Arc::new(Mutex::new(Vec::<PlaybackRecord>::new()));
        let sink = records.clone();
        let mut s = crate::tests::snapshot();
        let shared = Arc::new(Mutex::new(s.clone()));
        let mut publication = Publication {
            shared: shared.clone(),
            bookmark: None,
            awaiting_resume: false,
            checkpoint: Arc::new(move |s| {
                sink.lock().unwrap().push(PlaybackRecord::from(s));
                Ok(())
            }),
        };
        s.title = "制作访谈".into();
        publication.awaiting_resume = true;
        publication.publish(&mut s, true);
        assert!(records.lock().unwrap().is_empty());
        s.phase = PlaybackPhase::Failed;
        publication.publish(&mut s, true);
        {
            let result = records.lock().unwrap();
            assert_eq!(result[0].phase, PlaybackPhase::Failed);
            assert_eq!(result[0].position_seconds, 0.0);
            assert_eq!(result[0].dvd_title, None);
        }
        s.phase = PlaybackPhase::Playing;
        publication.awaiting_resume = false;
        publication.publish(&mut s, true);
        s.title = "原盘菜单".into();
        s.dvd_menu = true;
        s.dvd_title = None;
        s.duration_seconds = None;
        s.position_seconds = 0.0;
        s.phase = PlaybackPhase::Stopped;
        publication.publish(&mut s, true);
        let saved = records.lock().unwrap();
        assert_eq!(saved.last().unwrap().title, "制作访谈");
        assert_eq!(saved.last().unwrap().dvd_title, Some(2));
        assert_eq!(saved.last().unwrap().position_seconds, 50.0);
        assert_eq!(saved.last().unwrap().phase, PlaybackPhase::Stopped);
        assert_eq!(shared.lock().unwrap().position_seconds, 0.0);
        assert!(shared.lock().unwrap().dvd_menu);
    }
}
