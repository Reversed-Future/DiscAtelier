use discatelier_contracts::{AppError, PlaybackSettings};
use std::{
    io::Read,
    path::{Path, PathBuf},
};

const FILE: &str = "playback-settings.json";

/// Resolve only for this operation. An empty saved path means “use the bundle”.
pub fn vlc_path(app: &tauri::AppHandle, settings: &PlaybackSettings) -> Result<PathBuf, AppError> {
    resolve_vlc(settings, || crate::bundled_runtime::vlc_library(app))
}

fn resolve_vlc(
    settings: &PlaybackSettings,
    bundled: impl FnOnce() -> Option<PathBuf>,
) -> Result<PathBuf, AppError> {
    if !settings.vlc_library.trim().is_empty() {
        return discatelier_player_vlc::configured(settings);
    }
    let path = bundled().ok_or_else(|| {
        AppError::new("player", "未找到内置 VLC，请使用完整安装包修复安装。")
    })?;
    let mut runtime = settings.clone();
    runtime.vlc_library = path.to_string_lossy().into_owned();
    discatelier_player_vlc::configured(&runtime)
}

pub fn read(directory: &Path) -> Result<PlaybackSettings, AppError> {
    let file = match std::fs::File::open(directory.join(FILE)) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(PlaybackSettings::default())
        }
        Err(_) => return Err(AppError::new("settings", "无法读取播放设置。")),
    };
    let mut text = String::new();
    file.take(16385)
        .read_to_string(&mut text)
        .map_err(|_| AppError::new("settings", "播放设置不可读取。"))?;
    if text.len() > 16384 {
        return Err(AppError::new("settings", "播放设置超出长度限制。"));
    }
    serde_json::from_str(&text).map_err(|_| AppError::new("settings", "播放设置格式不正确。"))
}

pub fn save(directory: &Path, settings: &PlaybackSettings) -> Result<(), AppError> {
    if !settings.video_seek_seconds.is_finite() || settings.video_seek_seconds < 0.1 {
        return Err(AppError::new("validation", "视频跳转间隔至少为 0.1 秒。"));
    }
    if settings.mpv_executable.len() > 4096
        || settings.make_mkv_library.len() > 4096
        || settings.vlc_library.len() > 4096
    {
        return Err(AppError::new("validation", "路径过长。"));
    }
    if !settings.mpv_executable.is_empty() || !settings.make_mkv_library.is_empty() {
        discatelier_player_mpv::MpvProbe::configured(settings)?;
    }
    if !settings.vlc_library.is_empty() {
        discatelier_player_vlc::configured(settings)?;
    }
    let bytes = serde_json::to_vec(settings)
        .map_err(|_| AppError::new("settings", "无法保存播放设置。"))?;
    std::fs::create_dir_all(directory)
        .map_err(|_| AppError::new("settings", "无法访问设置目录。"))?;
    let temporary = directory.join(format!("playback-settings-{}.json", uuid::Uuid::new_v4()));
    std::fs::write(&temporary, bytes)
        .map_err(|_| AppError::new("settings", "无法保存播放设置。"))?;
    std::fs::rename(temporary, directory.join(FILE))
        .map_err(|_| AppError::new("settings", "无法替换播放设置。"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_vlc_path_uses_bundle_without_changing_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let dll = dir.path().join("libvlc.dll");
        std::fs::write(&dll, []).unwrap();
        let settings = PlaybackSettings::default();
        assert!(resolve_vlc(&settings, || None).is_err());
        assert!(resolve_vlc(&settings, || Some(dll.clone())).is_err());
        std::fs::write(dir.path().join("libvlccore.dll"), []).unwrap();
        std::fs::create_dir(dir.path().join("plugins")).unwrap();
        std::fs::write(dir.path().join("plugins/test.dll"), []).unwrap();
        assert_eq!(resolve_vlc(&settings, || Some(dll.clone())).unwrap(), dll);
        assert!(settings.vlc_library.is_empty());
        let mut custom = settings;
        custom.vlc_library = dll.to_string_lossy().into_owned();
        assert_eq!(resolve_vlc(&custom, || unreachable!()).unwrap(), dll);
        custom.vlc_library = "invalid".into();
        assert!(resolve_vlc(&custom, || unreachable!()).is_err());
    }
    #[test]
    fn video_seek_interval_defaults_and_round_trips() {
        let directory = std::env::temp_dir().join(format!("discatelier-seek-{}", uuid::Uuid::new_v4()));
        let mut settings = read(&directory).unwrap();
        assert_eq!(settings.video_seek_seconds, 2.0);
        settings.video_seek_seconds = 5.5;
        save(&directory, &settings).unwrap();
        for invalid in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            settings.video_seek_seconds = invalid;
            assert!(save(&directory, &settings).is_err());
        }
        assert_eq!(read(&directory).unwrap().video_seek_seconds, 5.5);
        std::fs::remove_file(directory.join(FILE)).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn smtc_is_opt_in_and_round_trips_without_replacing_other_preferences() {
        let directory = std::env::temp_dir().join(format!(
            "discatelier-smtc-settings-{}",
            uuid::Uuid::new_v4()
        ));
        assert!(!read(&directory).unwrap().smtc_enabled);
        std::fs::create_dir_all(&directory).unwrap();
        let mut old = serde_json::to_value(PlaybackSettings::default()).unwrap();
        old.as_object_mut().unwrap().remove("smtcEnabled");
        std::fs::write(directory.join(FILE), serde_json::to_vec(&old).unwrap()).unwrap();
        let mut settings = read(&directory).unwrap();
        assert!(!settings.smtc_enabled);
        settings.smtc_enabled = true;
        save(&directory, &settings).unwrap();
        let stored = read(&directory).unwrap();
        assert!(stored.smtc_enabled);
        let mut unchanged = serde_json::to_value(stored).unwrap();
        unchanged.as_object_mut().unwrap().remove("smtcEnabled");
        assert_eq!(unchanged, old);
        settings.smtc_enabled = false;
        save(&directory, &settings).unwrap();
        assert!(!read(&directory).unwrap().smtc_enabled);
    }
}
