use crate::{
    commands::{run, LibraryState},
    data_location::DataLocation,
    logging,
};
use discatelier_contracts::AppError;
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::Command,
};
use tauri_plugin_dialog::DialogExt;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Read,
    Choose,
    Unlink,
    Launch,
}

fn error(message: &str) -> AppError {
    AppError::new("game_launcher", message)
}

fn io_error(cause: std::io::Error) -> AppError {
    logging::write(
        "error",
        "game-launcher",
        "关联文件访问失败",
        Some(&cause.to_string()),
    );
    error("无法读写游戏关联，请检查应用数据目录权限。")
}

// Keep local launch targets outside imported edition data and portable backups.
fn binding(root: &Path, edition: &str) -> Result<PathBuf, AppError> {
    let id = uuid::Uuid::parse_str(edition).map_err(|_| error("游戏版本无效。"))?;
    Ok(root.join("game-launchers").join(format!("{id}.json")))
}

fn read(file: &Path) -> Result<Option<PathBuf>, AppError> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice::<PathBuf>(&bytes)
            .map(Some)
            .map_err(|_| error("游戏关联损坏，请重新选择程序。")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_error(e)),
    }
}

fn validate(path: &Path) -> Result<(), AppError> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("exe"))
        || !matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
    {
        return Err(error("请选择本地磁盘上的 .exe 游戏程序。"));
    }
    if !path.is_file() {
        return Err(error("找不到游戏程序，请检查磁盘或重新关联。"));
    }
    Ok(())
}

fn save(file: &Path, path: &Path) -> Result<(), AppError> {
    validate(path)?;
    let folder = file.parent().ok_or_else(|| error("游戏关联目录不可用。"))?;
    fs::create_dir_all(folder).map_err(io_error)?;
    let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(io_error)?;
    serde_json::to_writer(&mut temp, path).map_err(|_| error("无法保存游戏路径。"))?;
    temp.persist(file).map_err(|e| io_error(e.error))?;
    Ok(())
}

fn unlink(file: &Path) -> Result<(), AppError> {
    match fs::remove_file(file) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(io_error(e)),
        _ => Ok(()),
    }
}

fn launch(path: &Path) -> Result<std::process::Child, AppError> {
    validate(path)?;
    let folder = path.parent().ok_or_else(|| error("游戏目录不可用。"))?;
    // Many games load assets relative to the working directory. No shell or arguments.
    Command::new(path)
        .current_dir(folder)
        .spawn()
        .map_err(|cause| {
            logging::write(
                "error",
                "game-launcher",
                "创建游戏进程失败",
                Some(&cause.to_string()),
            );
            error(&format!("游戏启动失败。{cause}"))
        })
}

// The webview never supplies an executable path. Only a native picker can bind one.
#[tauri::command]
pub async fn game_launcher(
    window: tauri::WebviewWindow,
    location: tauri::State<'_, DataLocation>,
    state: tauri::State<'_, LibraryState>,
    edition_id: String,
    action: Action,
) -> Result<Option<PathBuf>, AppError> {
    if window.label() != "main" {
        return Err(error("请在收藏详情中操作。"));
    }
    let file = binding(&location.0, &edition_id)?;
    if matches!(action, Action::Choose | Action::Launch) {
        run(state.inner().clone(), move |s| {
            if s.edition_content(&edition_id)?
                .is_some_and(|c| c.game.is_some())
            {
                Ok(())
            } else {
                Err(error("请重新打开游戏收藏。"))
            }
        })
        .await?;
    }
    tauri::async_runtime::spawn_blocking(move || match action {
        Action::Read => read(&file),
        Action::Choose => {
            let selected = window
                .dialog()
                .file()
                .set_parent(&window)
                .set_title("选择游戏启动程序")
                .add_filter("游戏程序", &["exe"])
                .blocking_pick_file();
            let Some(selected) = selected else {
                return read(&file);
            };
            let path = selected
                .into_path()
                .map_err(|_| error("无法读取所选文件路径。"))?;
            save(&file, &path)?;
            Ok(Some(path))
        }
        Action::Unlink => {
            unlink(&file)?;
            Ok(None)
        }
        Action::Launch => {
            let path = read(&file)?.ok_or_else(|| error("请先关联游戏程序。"))?;
            let child = launch(&path)?;
            logging::write(
                "info",
                "game-launcher",
                "已启动游戏",
                Some(&format!("pid={}", child.id())),
            );
            Ok(Some(path))
        }
    })
    .await
    .map_err(|_| error("游戏操作未完成，请重试。"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_links_and_safe_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let link = binding(dir.path(), &uuid::Uuid::new_v4().to_string()).unwrap();
        let other = binding(dir.path(), &uuid::Uuid::new_v4().to_string()).unwrap();
        assert!(binding(dir.path(), "../other").is_err());
        assert!(read(&link).unwrap().is_none());
        let a = dir.path().join("游戏 启动.EXE");
        let b = dir.path().join("another.exe");
        fs::write(&a, b"").unwrap();
        fs::write(&b, b"").unwrap();
        save(&link, &a).unwrap();
        assert!(read(&other).unwrap().is_none());
        assert!(save(&link, &link).is_err());
        assert!(save(&link, Path::new("relative.exe")).is_err());
        assert_eq!(read(&link).unwrap().as_ref(), Some(&a));
        assert!(launch(&a).is_err());
        save(&link, &b).unwrap();
        assert_eq!(read(&link).unwrap().as_ref(), Some(&b));
        unlink(&link).unwrap();
        assert!(read(&link).unwrap().is_none());
        assert!(a.exists() && b.exists());
        assert!(validate(&dir.path().join("missing.exe")).is_err());
    }
}
