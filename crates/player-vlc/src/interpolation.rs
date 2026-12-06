//! Use only the bundled VLC 3.0.22 runtime with its verified filter scheduling ABI.
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

const FILES: [(&str, &str); 4] = [
    (
        "vlc/libvlc.dll",
        "fae8372721bebb22d61a07997e88974cb47ce95e3c6e65bea067f05bf961d480",
    ),
    (
        "vlc/libvlccore.dll",
        "c60bae45e8acad3515294afa3f8e15d541be512622a6e689fc35be60ac4e31a7",
    ),
    (
        "rife-v4.6/flownet.bin",
        "f334ed2260149ce0188a6dcf049844e8b0cdd912e01cbcfb63553157d2508958",
    ),
    (
        "rife-v4.6/flownet.param",
        "724569596bcd1e7b9fa50455c604777ebed99746d2ef40aa86e31b5725f1053c",
    ),
];

use std::{os::windows::ffi::OsStrExt, path::PathBuf, sync::Mutex};

const PLUGIN: &str = "vlc/plugins/video_filter/libatelier_rife_plugin.dll";
type Configure = unsafe extern "C" fn(i32);
type Root = unsafe extern "C" fn(*const u16) -> i32;
type Read = unsafe extern "C" fn(*mut i32);
pub(crate) type Preload = unsafe extern "C" fn(i32) -> i32;

struct Module {
    configure: Configure,
    read: Read,
    preload: Preload,
    presented: unsafe extern "C" fn() -> i32,
    _library: libloading::Library,
}

#[derive(Default)]
struct Control {
    module: Option<Module>,
    models: Option<PathBuf>,
    options: Option<i32>,
    request: Option<(String, u64)>,
    revision: u64,
}

static CONTROL: Mutex<Control> = Mutex::new(Control {
    module: None,
    models: None,
    options: None,
    request: None,
    revision: 0,
});

pub fn configure(models: &Path, options: i32) {
    apply(models, options, None);
}

pub fn configure_live(models: &Path, options: i32, session: &str) {
    apply(models, options, Some(session));
}

fn apply(models: &Path, options: i32, session: Option<&str>) {
    if let Ok(mut state) = CONTROL.lock() {
        if session.is_some() && state.options == Some(options) {
            return;
        }
        state.revision = state.revision.wrapping_add(1);
        // Only enable, quality and target-rate changes warrant parking the
        // media clock. Scene protection and remembering a preference stay live.
        let changed = (state.options.unwrap_or_default() ^ options) & (1 | (7 << 8) | (!0 << 12));
        state.request = session
            .filter(|_| {
                changed != 0
                    && options & 1 != 0
                    && matches!((options >> 8) & 7, 5..=7)
                    && state.module.is_some()
            })
            .map(|id| (id.to_owned(), state.revision));
        state.models = Some(models.to_owned());
        state.options = Some(options);
        if let Some(module) = &state.module {
            unsafe {
                (module.configure)(options);
            }
        }
    }
}

pub(crate) fn request(id: &str) -> Option<(u64, Preload)> {
    let state = CONTROL.lock().ok()?;
    let (session, revision) = state.request.as_ref()?;
    (session == id).then_some((*revision, state.module.as_ref()?.preload))
}

pub(crate) fn finish(id: &str, revision: u64) {
    if let Ok(mut state) = CONTROL.lock() {
        if state
            .request
            .as_ref()
            .is_some_and(|(session, n)| session == id && *n == revision)
        {
            state.request = None;
        }
    }
}

pub fn preload_hits() -> i32 {
    let function = CONTROL
        .lock()
        .ok()
        .and_then(|s| s.module.as_ref().map(|m| m.preload));
    function.map_or(0, |f| unsafe { f(4) })
}

pub(crate) fn presented() -> Option<i32> {
    let read = CONTROL.lock().ok()?.module.as_ref()?.presented;
    let count = unsafe { read() };
    (count >= 0).then_some(count)
}

pub fn metrics() -> [i32; 5] {
    let mut values = [0; 5];
    if let Ok(state) = CONTROL.lock() {
        if let Some(module) = &state.module {
            unsafe {
                (module.read)(values.as_mut_ptr());
            }
        }
    }
    values
}

fn matches(root: &Path, files: &[(&str, &str)]) -> bool {
    files.iter().all(|(name, expected)| {
        fs::read(root.join(name))
            .is_ok_and(|bytes| format!("{:x}", Sha256::digest(bytes)) == *expected)
    })
}
pub fn part_verified(root: &Path, name: &str) -> bool {
    FILES[2..].iter().any(|item| {
        Path::new(item.0).file_name() == Some(name.as_ref())
            && matches(root, std::slice::from_ref(item))
    })
}

pub fn models_verified(root: &Path) -> bool {
    matches(root, &FILES[2..])
}

pub fn runtime_verified(root: &Path) -> bool {
    root.join("atelier-rife.exe").is_file()
        && root.join(PLUGIN).is_file()
        && matches(root, &FILES[..2])
}

pub(super) fn available(vlc: &Path) -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let Some(root) = exe.parent() else {
        return false;
    };
    let Ok(path) = vlc.canonicalize() else {
        return false;
    };
    if !root
        .join("vlc/libvlc.dll")
        .canonicalize()
        .is_ok_and(|p| p == path)
        || !runtime_verified(root)
    {
        return false;
    }
    let Ok(mut state) = CONTROL.lock() else {
        return false;
    };
    let models = state.models.as_deref().unwrap_or(root);
    if !models_verified(models) {
        return false;
    }
    let wide: Vec<_> = models.as_os_str().encode_wide().chain([0]).collect();
    if state.module.is_none() {
        let Ok(path) = root.join(PLUGIN).canonicalize() else {
            return false;
        };
        let Ok(library) = crate::ffi::load_library(&path) else {
            return false;
        };
        unsafe {
            let Ok(set_root) = library.get::<Root>(b"atelier_rife_root_v1\0") else {
                return false;
            };
            let Ok(configure) = library.get::<Configure>(b"atelier_rife_configure_v1\0") else {
                return false;
            };
            let Ok(read) = library.get::<Read>(b"atelier_rife_read_v1\0") else {
                return false;
            };
            let Ok(preload) = library.get::<Preload>(b"atelier_rife_preroll_v1\0") else {
                return false;
            };
            let Ok(presented) =
                library.get::<unsafe extern "C" fn() -> i32>(b"atelier_rife_presented_v1\0")
            else {
                return false;
            };
            if set_root(wide.as_ptr()) == 0 {
                return false;
            }
            state.module = Some(Module {
                configure: *configure,
                read: *read,
                preload: *preload,
                presented: *presented,
                _library: library,
            });
        }
    }
    if let (Some(module), Some(options)) = (&state.module, state.options) {
        unsafe {
            (module.configure)(options);
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_component_keeps_normal_playback() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        assert!(!runtime_verified(root));
        assert!(!models_verified(root));
    }
}
