//! The application bundle is read-only. Keep the user's selection in their data directory.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub(super) const MODEL: &str = "rife-v4.6";

pub(super) fn bundled() -> Option<PathBuf> {
    Some(
        std::env::current_exe()
            .ok()?
            .parent()?
            .join("bundled-models"),
    )
}

fn selection(data: &Path) -> PathBuf {
    data.join(MODEL).join("source")
}

pub(super) fn select(data: &Path, bundled: bool) -> io::Result<()> {
    fs::create_dir_all(data.join(MODEL))?;
    fs::write(selection(data), if bundled { "bundled" } else { "local" })
}

fn use_bundle(data: &Path) -> bool {
    // Older versions leave the graph in this directory on uninstall. Respect
    // that choice as well as existing imports, even when updating offline.
    !data.join(MODEL).exists() || fs::read(selection(data)).is_ok_and(|v| v == b"bundled")
}

pub(super) fn active(data: &Path) -> PathBuf {
    if use_bundle(data) {
        if let Some(path) = bundled() {
            return path;
        }
    }
    data.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_install_upgrade_uninstall_and_restore() {
        let root = std::env::temp_dir().join(format!("rife-source-{}", uuid::Uuid::new_v4()));
        assert!(use_bundle(&root));
        fs::create_dir_all(root.join(MODEL)).unwrap();
        fs::write(root.join(MODEL).join("flownet.param"), b"old graph").unwrap();
        assert!(!use_bundle(&root));
        select(&root, true).unwrap();
        assert_eq!(active(&root), bundled().unwrap());
        select(&root, false).unwrap();
        assert_eq!(active(&root), root);
        assert_eq!(
            fs::read(root.join(MODEL).join("flownet.param")).unwrap(),
            b"old graph"
        );
    }
}
