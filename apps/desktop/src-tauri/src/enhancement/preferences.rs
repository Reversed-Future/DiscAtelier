use super::{error, AppError};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::Path};
const FILE: &str = "video-enhancement.json";

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(i32)]
pub enum Mode {
    Auto,
    Animation,
    Live,
    Concert,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    enabled: bool,
    mode: Mode,
    factor: i32,
    height: i32,
    adaptive: bool,
    cuts: bool,
    duplicates: bool,
    flash: bool,
    hold: bool,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: Mode::Auto,
            factor: 2,
            height: 900,
            adaptive: true,
            cuts: true,
            duplicates: true,
            flash: true,
            hold: true,
        }
    }
}
impl Options {
    pub fn validate(self) -> Result<(), AppError> {
        if !matches!(self.height, 720 | 900 | 1080 | 1440)
            || !matches!(self.factor, 2..=4 | 30 | 60 | 120)
        {
            return Err(error("不支持的插帧倍率或分辨率。"));
        }
        Ok(())
    }
    // Private ABI, paired with native/control.h. Values are validated before use.
    pub fn word(self) -> i32 {
        let rate = match self.factor {
            30 => 5,
            60 => 6,
            120 => 7,
            multiplier => multiplier,
        };
        i32::from(self.enabled)
            | (i32::from(self.adaptive) << 1)
            | (i32::from(self.cuts) << 2)
            | (i32::from(self.duplicates) << 3)
            | (i32::from(self.flash) << 4)
            | (i32::from(self.hold) << 5)
            | ((self.mode as i32) << 6)
            | (rate << 8)
            | (self.height << 12)
    }
}
#[derive(Default, Serialize, Deserialize)]
pub struct Library {
    pub global: Options,
    pub copies: BTreeMap<String, Options>,
}
impl Library {
    pub fn remember(&mut self, copy: &str, options: Options, enabled: bool) -> bool {
        if enabled {
            self.copies.insert(copy.to_owned(), options);
            true
        } else {
            self.copies.remove(copy).is_some()
        }
    }
    pub fn for_copy(&self, copy: &str) -> Options {
        self.copies.get(copy).copied().unwrap_or(self.global)
    }
    pub fn read(directory: &Path) -> Result<Self, AppError> {
        let bytes = match fs::read(directory.join(FILE)) {
            Ok(data) => data,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(_) => return Err(error("无法读取影像增强设置。")),
        };
        let mut choices: Self =
            serde_json::from_slice(&bytes).map_err(|_| error("影像增强设置格式无效。"))?;
        for options in std::iter::once(&mut choices.global).chain(choices.copies.values_mut()) {
            // Read old preview files without rewriting them during playback.
            if options.height == 540 {
                options.height = 720;
            }
            options.validate()?;
        }
        Ok(choices)
    }
    pub fn write(&self, directory: &Path) -> Result<(), AppError> {
        let failed = || error("无法保存影像增强设置。");
        let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|_| failed())?;
        serde_json::to_writer(temp.as_file_mut(), self).map_err(|_| failed())?;
        temp.persist(directory.join(FILE)).map_err(|_| failed())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forget_only_changes_next_playback() {
        let mut library = Library::default();
        let live = Options {
            factor: 120,
            ..Default::default()
        };
        assert!(library.remember("film", live, true));
        assert_eq!(library.for_copy("film").factor, 120);
        assert!(library.remember("film", live, false));
        assert_eq!(library.for_copy("film").factor, 2);
        assert_eq!(live.factor, 120);
        assert!(!library.remember("film", live, false));
    }
    #[test]
    fn legacy_quality_is_migrated_in_memory_only() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join(file!());
        let dir = source.parent().unwrap().join("fixtures");
        let old = include_bytes!("fixtures/video-enhancement.json");
        let loaded = Library::read(&dir).unwrap();
        assert_eq!(loaded.global.height, 720);
        assert_eq!(loaded.for_copy("film").height, 720);
        assert_eq!(loaded.for_copy("film").factor, 3);
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), old);
        let saved: Library = serde_json::from_slice(old).unwrap();
        assert!(saved.global.validate().is_err());
    }
    #[test]
    fn stable_copy_id_and_abi() {
        let mut c = Library::default();
        c.copies.insert(
            "copy".into(),
            Options {
                enabled: true,
                mode: Mode::Concert,
                height: 1440,
                factor: 4,
                ..Default::default()
            },
        );
        let d: Library = serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert_eq!(
            d.for_copy("copy").word(),
            (1440 << 12) | (4 << 8) | (3 << 6) | 63
        );
        assert_eq!(d.for_copy("other").word(), (900 << 12) | (2 << 8) | 62);
        for (factor, code) in [(30, 5), (60, 6), (120, 7)] {
            let fixed = Options {
                factor,
                height: 1080,
                ..Default::default()
            };
            assert!(fixed.validate().is_ok());
            assert_eq!(fixed.word(), (1080 << 12) | (code << 8) | 62);
        }
        assert!(Options {
            height: 800,
            ..Default::default()
        }
        .validate()
        .is_err());
        assert!(Options {
            factor: 5,
            ..Default::default()
        }
        .validate()
        .is_err());
    }
}
