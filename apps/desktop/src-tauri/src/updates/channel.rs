use super::github::{error, Release};
use discatelier_contracts::AppError;
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    #[default]
    Stable,
    Beta,
}

fn is_beta(version: &Version) -> bool {
    version.pre.as_str().strip_prefix("beta.").is_some_and(|n| {
        !n.is_empty() && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit())
    })
}

impl UpdateChannel {
    pub fn load(directory: &Path, installed: &Version) -> Self {
        match fs::read(directory.join("channel.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound && is_beta(installed) => {
                // Keep a fresh Beta installation subscribed across a later stable build.
                let _ = Self::Beta.save(directory);
                Self::Beta
            }
            Err(_) => Self::Stable,
        }
    }

    pub fn save(self, directory: &Path) -> Result<(), AppError> {
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(directory)?;
            let mut tmp = tempfile::NamedTempFile::new_in(directory)?;
            tmp.write_all(&serde_json::to_vec(&self)?)?;
            tmp.as_file().sync_all()?;
            tmp.persist(directory.join("channel.json"))?;
            Ok(())
        };
        write().map_err(|_| error("无法保存更新通道，请检查数据目录。"))
    }

    pub fn version(self, release: &Release) -> Result<Version, AppError> {
        let version = release
            .tag_name
            .strip_prefix('v')
            .and_then(|s| Version::parse(s).ok())
            .ok_or_else(|| error("发行版本格式无效。"))?;
        let eligible = if release.prerelease {
            self == Self::Beta && is_beta(&version)
        } else {
            version.pre.is_empty()
        };
        if release.draft || !version.build.is_empty() || !eligible {
            return Err(error("此发行版本不属于当前更新通道。"));
        }
        Ok(version)
    }

    pub fn newer(self, release: &Release, installed: &Version) -> bool {
        self.version(release)
            .is_ok_and(|v| v.cmp_precedence(installed).is_gt())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn release(tag: &str, prerelease: bool) -> Release {
        Release {
            tag_name: format!("v{tag}"),
            prerelease,
            draft: false,
            assets: vec![],
        }
    }

    #[test]
    fn stable_and_beta_upgrades_never_downgrade() {
        use UpdateChannel::*;
        let stable = release("0.9.4", false);
        let beta = release("0.9.4-beta.10", true);
        let old = Version::parse("0.9.3").unwrap();
        let early = Version::parse("0.9.4-beta.2").unwrap();
        assert!(!Stable.newer(&beta, &old));
        assert!(Beta.newer(&beta, &old));
        assert!(Beta.newer(&beta, &early));
        for channel in [Stable, Beta] {
            assert!(channel.newer(&stable, &early));
            assert!(!channel.newer(&release("0.9.3", false), &early));
            assert!(!channel.newer(&beta, &Version::parse("0.9.4").unwrap()));
            assert!(!channel.newer(&stable, &Version::parse("0.9.4").unwrap()));
        }
    }

    #[test]
    fn flags_and_beta_tags_must_agree() {
        for tag in [
            "1.0.0",
            "1.0.0-alpha.1",
            "1.0.0-rc.2",
            "1.0.0-beta",
            "1.0.0-beta.0",
            "1.0.0-beta.1.1",
            "1.0.0-beta.1+x",
        ] {
            assert!(UpdateChannel::Beta.version(&release(tag, true)).is_err());
        }
        assert!(UpdateChannel::Beta
            .version(&release("1.0.0-beta.1", false))
            .is_err());
        let mut draft = release("1.0.0-beta.1", true);
        draft.draft = true;
        assert!(UpdateChannel::Beta.version(&draft).is_err());
    }

    #[test]
    fn preference_survives_upgrades_and_opt_out() {
        let dir = tempfile::tempdir().unwrap();
        let stable = Version::parse("0.9.3").unwrap();
        let beta = Version::parse("0.9.4-beta.1").unwrap();
        let read = |v| UpdateChannel::load(dir.path(), v);
        assert_eq!(read(&stable), UpdateChannel::Stable);
        assert_eq!(read(&beta), UpdateChannel::Beta);
        assert_eq!(read(&stable), UpdateChannel::Beta);
        UpdateChannel::Stable.save(dir.path()).unwrap();
        assert_eq!(read(&beta), UpdateChannel::Stable);
    }
}
