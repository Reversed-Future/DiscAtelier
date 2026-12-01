use super::github;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io, path::Path};

const ROOTS: &[&str] = &["mpv", "netease-runtime", "vlc", "jre", "whisper"];

#[derive(Clone, Deserialize, Serialize)]
pub struct Compact {
    pub url: String,
    pub signature: String,
    pub requires: BTreeMap<String, String>,
}

impl Compact {
    pub fn valid(&self, release: &github::Release, version: &str) -> Option<u64> {
        let asset = github::asset(
            release,
            &format!("DiscAtelier_{version}_x64-update.exe"),
            github::MAX_PACKAGE,
        )
        .ok()?;
        if self.url != asset.url
            || self.signature.trim().is_empty()
            || self.signature.len() > 8192
            || self.requires.is_empty()
            || !self.requires.iter().all(|(name, hash)| {
                ROOTS.contains(&name.as_str())
                    && hash.len() == 64
                    && hash.bytes().all(|b| b.is_ascii_hexdigit())
            })
        {
            return None;
        }
        Some(asset.size)
    }
    pub fn installed(&self) -> bool {
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        let Some(root) = exe.parent() else {
            return false;
        };
        // The NSIS updater writes to its registered install directory. A portable copy
        // or isolated preview must never validate components from a different directory.
        let registered = windows_registry::CURRENT_USER
            .open(r"Software\Reversed-Future\DiscAtelier")
            .and_then(|key| key.get_string(""));
        let Ok(registered) = registered else {
            return false;
        };
        let Ok(registered) = fs::canonicalize(registered) else {
            return false;
        };
        fs::canonicalize(root).ok().as_ref() == Some(&registered) && self.matches(root)
    }
    fn matches(&self, root: &Path) -> bool {
        self.requires
            .iter()
            .all(|(name, expected)| fingerprint(&root.join(name)).ok().as_ref() == Some(expected))
    }
}

// The release builder uses the identical UTF-8 path order and NUL separator.
// An unreadable tree, a changed file or a directory link selects the full installer.
fn fingerprint(root: &Path) -> io::Result<String> {
    if root.symlink_metadata()?.file_type().is_symlink() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut entries = BTreeMap::new();
    let mut dirs = vec![root.to_owned()];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            let kind = entry.file_type()?;
            if kind.is_dir() {
                dirs.push(path);
            } else if kind.is_file() {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_str()
                    .ok_or(io::ErrorKind::InvalidData)?
                    .replace('\\', "/");
                // The installer refreshes these two aliases from the aacs resource.
                if root.file_name().is_some_and(|group| group == "vlc")
                    && matches!(name.as_str(), "libaacs.dll" | "libbdplus.dll")
                {
                    continue;
                }
                entries.insert(name, path);
            } else {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
    }
    let mut tree = Sha256::new();
    for (name, path) in entries {
        let mut hash = Sha256::new();
        io::copy(&mut fs::File::open(path)?, &mut hash)?;
        tree.update(name.as_bytes());
        tree.update([0]);
        tree.update(hash.finalize());
    }
    Ok(format!("{:x}", tree.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_component_contents_and_separate_vlc_resources() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("vlc");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("libvlc.dll"), b"1").unwrap();
        let expected = fingerprint(&root).unwrap();
        let compact = Compact {
            url: String::new(),
            signature: String::new(),
            requires: BTreeMap::from([("vlc".into(), expected)]),
        };
        assert!(compact.matches(dir.path()));
        fs::write(root.join("libaacs.dll"), b"alias").unwrap();
        assert!(compact.matches(dir.path()));
        fs::write(root.join("libvlc.dll"), b"2").unwrap();
        assert!(!compact.matches(dir.path()));
        fs::remove_file(root.join("libvlc.dll")).unwrap();
        assert!(!compact.matches(dir.path()));
    }
}
