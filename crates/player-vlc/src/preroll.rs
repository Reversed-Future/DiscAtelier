//! While the main media clock is paused, a silent video-only reader feeds
//! the same filter worker. Never move the user's playhead or open another audio output.
use crate::{
    ffi::{Api, Handle},
    interpolation::{self, Preload},
    player::Player,
};
use std::{
    ffi::CString,
    time::{Duration, Instant},
};

struct Reader<'a> {
    api: &'a Api,
    started: Instant,
    instance: Handle,
    handle: Handle,
}

impl<'a> Reader<'a> {
    fn start(api: &'a Api, location: &str, seconds: f64) -> Option<Self> {
        let location = CString::new(location).ok()?;
        let start = CString::new(format!(":start-time={:.3}", (seconds - 0.15).max(0.))).ok()?;
        let options = [
            c"--ignore-config",
            c"--no-media-library",
            c"--no-audio",
            c"--no-spu",
            c"--vout=dummy",
            c"--no-drop-late-frames",
            c"--no-skip-frames",
            c"--video-filter=atelier_preroll",
        ];
        let args = options.map(|v| v.as_ptr());
        unsafe {
            let instance = (api.libvlc_new)(args.len() as i32, args.as_ptr());
            if instance.is_null() {
                return None;
            }
            let media = (api.libvlc_media_new_location)(instance, location.as_ptr());
            if media.is_null() {
                (api.libvlc_release)(instance);
                return None;
            }
            (api.libvlc_media_add_option)(media, c":avcodec-hw=none".as_ptr());
            (api.libvlc_media_add_option)(media, start.as_ptr());
            let handle = (api.libvlc_media_player_new_from_media)(media);
            (api.libvlc_media_release)(media);
            if handle.is_null() {
                (api.libvlc_release)(instance);
                return None;
            }
            let reader = Self {
                api,
                started: Instant::now(),
                instance,
                handle,
            };
            if (api.libvlc_media_player_play)(handle) != 0 {
                return None;
            }
            Some(reader)
        }
    }
}
impl Drop for Reader<'_> {
    fn drop(&mut self) {
        unsafe {
            (self.api.libvlc_media_player_stop)(self.handle);
            (self.api.libvlc_media_player_release)(self.handle);
            (self.api.libvlc_release)(self.instance);
        }
    }
}

struct Pending<'a> {
    version: u64,
    command: Preload,
    started: Instant,
    resume: bool,
    armed: bool,
    reader: Option<Reader<'a>>,
}

pub struct Preroll<'a> {
    player: &'a Player,
    id: String,
    pending: Option<Pending<'a>>,
}
impl<'a> Preroll<'a> {
    pub fn new(player: &'a Player, id: &str) -> Self {
        Self {
            player,
            id: id.to_owned(),
            pending: None,
        }
    }

    fn pause(&self, paused: bool) {
        unsafe {
            (self.player.api.libvlc_media_player_set_pause)(self.player.handle, paused.into())
        }
    }
    fn finish(&mut self, commit: bool, resume: bool) {
        if let Some(mut p) = self.pending.take() {
            drop(p.reader.take());
            if p.armed {
                unsafe {
                    (p.command)(if commit { 3 } else { 0 });
                }
            }
            interpolation::finish(&self.id, p.version);
            if resume && p.resume {
                self.pause(false);
            }
        }
    }
    pub fn cancel(&mut self, resume: bool) {
        self.finish(false, resume);
        if let Some((revision, _)) = interpolation::request(&self.id) {
            interpolation::finish(&self.id, revision);
        }
    }
    pub fn tick(&mut self, location: &str, state: i32, seconds: f64, seekable: bool) -> bool {
        let Some((version, command)) = interpolation::request(&self.id) else {
            self.finish(false, true);
            return false;
        };
        if self.pending.as_ref().is_none_or(|p| p.version != version) {
            let resume = self.pending.as_ref().map_or(state != 4, |p| p.resume);
            self.finish(false, false);
            if !seekable || !matches!(state, 3 | 4) {
                interpolation::finish(&self.id, version);
                if resume && state == 4 {
                    self.pause(false);
                }
                return false;
            }
            if state != 4 {
                self.pause(true);
            }
            self.pending = Some(Pending {
                version,
                command,
                started: Instant::now(),
                resume,
                armed: false,
                reader: None,
            });
        }
        let p = self.pending.as_mut().unwrap();
        if p.started.elapsed() > Duration::from_secs(12) {
            self.finish(false, true);
            return false;
        }
        if state != 4 {
            return true;
        }
        let result = unsafe { command(if p.armed { 2 } else { 1 }) };
        p.armed = true;
        match result {
            0 => return true,
            1 => {
                if p.reader.is_none() {
                    p.reader = Reader::start(&self.player.api, location, seconds);
                }
                if let Some(reader) = &p.reader {
                    if reader.started.elapsed() < Duration::from_secs(4)
                        && !matches!(
                            unsafe { (reader.api.libvlc_media_player_get_state)(reader.handle) },
                            5..=7
                        )
                    {
                        return true;
                    }
                }
            }
            _ => {}
        }
        self.finish(result == 2, true);
        false
    }
}
impl Drop for Preroll<'_> {
    fn drop(&mut self) {
        self.finish(false, false);
    }
}
