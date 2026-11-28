use crate::commands::{run, LibraryState};
use discatelier_application::MediaRepository;
use discatelier_contracts::{AppError, MediaBinding as Binding};
use discatelier_storage::media_relocation::MEDIA_EXTENSIONS;
use serde::Serialize;
use std::path::{Path, PathBuf};

const MAX_FILES: usize = 20_000;
fn error(message: impl Into<String>) -> AppError {
    AppError::new("local-files", message)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub path: String,
    pub relative_path: String,
    pub name: String,
    pub size: u64,
}

fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    // `canonicalize` returns extended-length paths. UNC shares become
    // `\\?\UNC\server\share`; stripping only the `\\?\` prefix would leave
    // `UNC\server\share`, which is not an absolute Windows path.
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_owned()
}

#[tauri::command]
pub fn local_files_scan(folder: String) -> Result<Vec<ScannedFile>, AppError> {
    let root = PathBuf::from(&folder);
    if !root.is_absolute() || !root.is_dir() {
        crate::logging::write(
            "error",
            "local-files",
            "扫描文件夹校验失败",
            Some(&format!(
                "absolute={} exists={} path={}",
                root.is_absolute(),
                root.is_dir(),
                folder
            )),
        );
        return Err(error("请选择有效的文件夹。"));
    }
    let root = root.canonicalize().map_err(|cause| {
        crate::logging::write(
            "error",
            "local-files",
            "扫描文件夹无法访问",
            Some(&format!("path={} error={cause}", folder)),
        );
        error("无法访问所选文件夹。")
    })?;
    let mut pending = vec![root.clone()];
    let mut files = Vec::new();
    while let Some(directory) = pending.pop() {
        let entries = std::fs::read_dir(&directory)
            .map_err(|_| error(format!("无法读取目录：{}", directory.display())))?;
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                pending.push(path);
                continue;
            }
            if !kind.is_file() || files.len() >= MAX_FILES {
                continue;
            }
            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if !MEDIA_EXTENSIONS.contains(&extension.as_str()) {
                continue;
            }
            let Ok(relative) = path.strip_prefix(&root) else {
                continue;
            };
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            files.push(ScannedFile {
                path: display_path(&path),
                relative_path: relative.to_string_lossy().replace('\\', "/"),
                name: path
                    .file_name()
                    .and_then(|value| value.to_str())
                    .unwrap_or_default()
                    .to_owned(),
                size: metadata.len(),
            });
        }
    }
    files.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(files)
}

#[tauri::command]
pub async fn local_files_get(
    state: tauri::State<'_, LibraryState>,
) -> Result<Vec<Binding>, AppError> {
    run(state.inner().clone(), |s| s.media_store().active_bindings()).await
}

#[tauri::command]
pub async fn local_file_reveal(
    state: tauri::State<'_, LibraryState>,
    copy_id: String,
    path: String,
) -> Result<(), AppError> {
    let b = find(state.inner().clone(), copy_id, path).await?;
    tauri_plugin_opener::reveal_item_in_dir(&b.path)
        .map_err(|_| error("无法在文件资源管理器中定位这个文件。"))
}

#[tauri::command]
pub async fn local_files_save(
    state: tauri::State<'_, LibraryState>,
    bindings: Vec<Binding>,
) -> Result<(), AppError> {
    run(state.inner().clone(), move |s| {
        s.media_store().save_bindings(bindings)
    })
    .await
}

pub async fn find(state: LibraryState, copy_id: String, path: String) -> Result<Binding, AppError> {
    run(state, move |s| {
        s.media_store()
            .active_bindings()?
            .into_iter()
            .find(|b| b.copy_id == copy_id && b.path == path)
            .ok_or_else(|| error("该文件没有关联到这个收藏，或仍需重新定位。"))
    })
    .await
}

pub fn is_audio(path: &str) -> bool {
    discatelier_storage::media_relocation::is_audio(Path::new(path))
}

#[cfg(test)]
mod tests {
    use super::display_path;
    use std::path::Path;

    #[test]
    fn display_path_keeps_unc_shares_absolute() {
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\server\share\live\show.mkv")),
            r"\\server\share\live\show.mkv"
        );
    }

    #[test]
    fn display_path_strips_verbatim_prefix_from_local_drives() {
        assert_eq!(
            display_path(Path::new(r"\\?\G:\DiscAtelier\live\show.mkv")),
            r"G:\DiscAtelier\live\show.mkv"
        );
    }
}
