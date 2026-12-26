//! libVLC 3 ABI, checked against VideoLAN's vlc-3.0 public headers.
//! Pointers stay on one worker thread. The library outlives every VLC object.
use discatelier_contracts::AppError;
use libloading::Library;
use std::{
    ffi::{c_char, c_float, c_int, c_uint, c_void, CStr},
    path::Path,
};

pub type Handle = *mut c_void;
#[repr(C)]
struct ChapterDescription {
    offset: i64,
    duration: i64,
    name: *mut c_char,
}

impl Api {
    // VLC 3 libvlc_media_player.h. Keep allocations and pointers on the VLC worker.
    pub(crate) fn local_chapters(&self, player: Handle) -> Vec<(u64, String)> {
        type List = *mut *mut ChapterDescription;
        type Read = unsafe extern "C" fn(Handle, c_int, *mut List) -> c_int;
        type Release = unsafe extern "C" fn(List, c_uint);
        unsafe {
            let (Ok(read), Ok(release)) = (
                self._library.get::<Read>(b"libvlc_media_player_get_full_chapter_descriptions\0"),
                self._library.get::<Release>(b"libvlc_chapter_descriptions_release\0"),
            ) else { return Vec::new() };
            let mut list: List = std::ptr::null_mut();
            let count = read(player, -1, &mut list);
            if count <= 0 || list.is_null() { return Vec::new(); }
            let mut rows = Vec::new();
            for i in 0..count.min(1000) {
                let Some(row) = (*list.add(i as usize)).as_ref() else { continue };
                if row.offset < 0 { continue; }
                let title = if row.name.is_null() { String::new() } else {
                    CStr::from_ptr(row.name).to_string_lossy().chars().take(250).collect()
                };
                rows.push((row.offset as u64, title));
            }
            release(list, count as u32);
            rows
        }
    }
}
#[repr(C)]
pub struct AudioDevice {
    pub next: *mut AudioDevice,
    pub id: *mut c_char,
    pub description: *mut c_char,
}
#[repr(C)]
pub struct Track {
    pub id: c_int,
    pub name: *mut c_char,
    pub next: *mut Track,
}
#[repr(C)]
pub struct Title {
    pub duration: i64,
    pub name: *mut c_char,
    pub flags: c_uint,
}
#[repr(C)]
pub struct MediaAudioTrack {
    pub channels: c_uint,
    pub rate: c_uint,
}
/// libVLC 3 `libvlc_media_track_t`. The union is a pointer to the type-specific
/// struct; the pointer arm is selected by track_type (0 audio, 1 video).
#[repr(C)]
pub struct MediaTrack {
    pub codec: u32,
    pub original_fourcc: u32,
    pub id: c_int,
    pub track_type: c_int,
    pub profile: c_int,
    pub level: c_int,
    pub audio: *mut MediaAudioTrack,
    pub bitrate: c_uint,
    pub language: *mut c_char,
    pub description: *mut c_char,
}
pub(crate) fn load_library(path: &Path) -> Result<Library, libloading::Error> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::LibraryLoader::{LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32};
        libloading::os::windows::Library::load_with_flags(path, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32).map(Into::into)
    }
    #[cfg(not(windows))]
    unsafe { Library::new(path) }
}
#[cfg(feature = "rife-preview")]
impl Api {
    pub(crate) fn video_track(&self) -> Option<unsafe extern "C" fn(Handle) -> c_int> {
        unsafe { self._library.get(b"libvlc_video_get_track\0").ok().map(|symbol| *symbol) }
    }
    pub(crate) fn media_stats(&self) -> Option<crate::frame_rate::GetStats> {
        unsafe { self._library.get(b"libvlc_media_get_stats\0").ok().map(|symbol| *symbol) }
    }
}
macro_rules! api {
    ($($name:ident: $signature:ty),+ $(,)?) => {
        pub struct Api {
            $(pub $name: $signature,)+
            _library: Library,
        }
        impl Api {
            pub fn load(path: &Path) -> Result<Self, AppError> {
                // Absolute path and restricted dependency search; no global DLL/PATH changes.
                let library = load_library(path).map_err(|e| error(format!("无法加载 libVLC：{e}")))?;
                let api = unsafe {
                    Self {
                        $($name: *library.get::<$signature>(concat!(stringify!($name), "\0").as_bytes())
                            .map_err(|_| error(concat!("libVLC 缺少接口：", stringify!($name))))?,)+
                        _library: library,
                    }
                };
                let version = unsafe { text((api.libvlc_get_version)()) };
                if !version.starts_with("3.") {
                    return Err(error("此后端需要 libVLC 3.x。"));
                }
                Ok(api)
            }
        }
    };
}
api! {
    libvlc_get_version: unsafe extern "C" fn() -> *const c_char,
    libvlc_new: unsafe extern "C" fn(c_int, *const *const c_char) -> Handle,
    libvlc_release: unsafe extern "C" fn(Handle),
    libvlc_media_new_location: unsafe extern "C" fn(Handle, *const c_char) -> Handle,
    libvlc_media_new_callbacks: unsafe extern "C" fn(Handle, unsafe extern "C" fn(Handle, *mut Handle, *mut u64) -> c_int,
        unsafe extern "C" fn(Handle, *mut u8, usize) -> isize, unsafe extern "C" fn(Handle, u64) -> c_int,
        unsafe extern "C" fn(Handle), Handle) -> Handle,
    libvlc_media_add_option: unsafe extern "C" fn(Handle, *const c_char),
    libvlc_media_release: unsafe extern "C" fn(Handle),
    libvlc_media_player_get_media: unsafe extern "C" fn(Handle) -> Handle,
    libvlc_media_tracks_get: unsafe extern "C" fn(Handle, *mut *mut *mut MediaTrack) -> c_uint,
    libvlc_media_tracks_release: unsafe extern "C" fn(*mut *mut MediaTrack, c_uint),
    libvlc_media_get_codec_description: unsafe extern "C" fn(c_int, u32) -> *const c_char,
    libvlc_free: unsafe extern "C" fn(Handle),
    libvlc_media_get_meta: unsafe extern "C" fn(Handle, c_int) -> *mut c_char,
    libvlc_media_subitems: unsafe extern "C" fn(Handle) -> Handle,
    libvlc_media_list_lock: unsafe extern "C" fn(Handle),
    libvlc_media_list_unlock: unsafe extern "C" fn(Handle),
    libvlc_media_list_count: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_list_item_at_index: unsafe extern "C" fn(Handle, c_int) -> Handle,
    libvlc_media_list_release: unsafe extern "C" fn(Handle),
    libvlc_media_player_new: unsafe extern "C" fn(Handle) -> Handle,
    libvlc_audio_output_device_enum: unsafe extern "C" fn(Handle) -> *mut AudioDevice,
    libvlc_audio_output_device_list_release: unsafe extern "C" fn(*mut AudioDevice),
    libvlc_audio_output_device_set: unsafe extern "C" fn(Handle, *const c_char, *const c_char),
    libvlc_audio_output_device_get: unsafe extern "C" fn(Handle) -> *mut c_char,
    libvlc_media_player_new_from_media: unsafe extern "C" fn(Handle) -> Handle,
    libvlc_media_player_release: unsafe extern "C" fn(Handle),
    libvlc_media_player_set_hwnd: unsafe extern "C" fn(Handle, Handle),
    libvlc_media_player_play: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_player_stop: unsafe extern "C" fn(Handle),
    libvlc_media_player_set_pause: unsafe extern "C" fn(Handle, c_int),
    libvlc_media_player_get_state: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_player_get_time: unsafe extern "C" fn(Handle) -> i64,
    libvlc_media_player_set_time: unsafe extern "C" fn(Handle, i64),
    libvlc_media_player_get_length: unsafe extern "C" fn(Handle) -> i64,
    libvlc_media_player_is_seekable: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_player_set_rate: unsafe extern "C" fn(Handle, c_float) -> c_int,
    libvlc_audio_set_volume: unsafe extern "C" fn(Handle, c_int) -> c_int,
    libvlc_media_player_get_chapter_count: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_player_set_chapter: unsafe extern "C" fn(Handle, c_int),
    libvlc_media_player_get_title: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_media_player_set_title: unsafe extern "C" fn(Handle, c_int),
    libvlc_media_player_get_full_title_descriptions: unsafe extern "C" fn(Handle, *mut *mut *mut Title) -> c_int,
    libvlc_title_descriptions_release: unsafe extern "C" fn(*mut *mut Title, c_uint),
    libvlc_media_player_navigate: unsafe extern "C" fn(Handle, c_uint),
    libvlc_video_set_mouse_input: unsafe extern "C" fn(Handle, c_uint),
    libvlc_video_set_key_input: unsafe extern "C" fn(Handle, c_uint),
    libvlc_video_take_snapshot: unsafe extern "C" fn(Handle, c_uint, *const c_char, c_uint, c_uint) -> c_int,
    libvlc_media_player_set_video_title_display: unsafe extern "C" fn(Handle, c_int, c_uint),
    libvlc_video_get_spu: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_video_set_spu: unsafe extern "C" fn(Handle, c_int) -> c_int,
    libvlc_video_get_spu_description: unsafe extern "C" fn(Handle) -> *mut Track,
    libvlc_audio_get_track: unsafe extern "C" fn(Handle) -> c_int,
    libvlc_audio_set_track: unsafe extern "C" fn(Handle, c_int) -> c_int,
    libvlc_audio_get_track_description: unsafe extern "C" fn(Handle) -> *mut Track,
    libvlc_track_description_list_release: unsafe extern "C" fn(*mut Track),
    libvlc_audio_equalizer_new: unsafe extern "C" fn() -> Handle,
    libvlc_audio_equalizer_release: unsafe extern "C" fn(Handle),
    libvlc_audio_equalizer_set_preamp: unsafe extern "C" fn(Handle, c_float) -> c_int,
    libvlc_audio_equalizer_set_amp_at_index: unsafe extern "C" fn(Handle, c_float, c_uint) -> c_int,
    libvlc_media_player_set_equalizer: unsafe extern "C" fn(Handle, Handle) -> c_int,
}
#[track_caller]
pub fn error(message: impl Into<String>) -> AppError {
    AppError::new("dvd", message)
}
pub unsafe fn text(pointer: *const c_char) -> String {
    if pointer.is_null() {
        String::new()
    } else {
        CStr::from_ptr(pointer).to_string_lossy().into_owned()
    }
}
