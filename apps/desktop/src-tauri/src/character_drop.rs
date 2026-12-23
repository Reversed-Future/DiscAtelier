use base64::{engine::general_purpose::STANDARD, Engine};
use discatelier_contracts::AppError;
use std::{io::Read, path::PathBuf, sync::Mutex, time::Instant};
use tauri::{DragDropEvent, State};

#[derive(Default)]
pub struct DroppedImage(Mutex<Option<(PathBuf, Instant)>>);

impl DroppedImage {
    pub fn remember(&self, label: &str, drop: &DragDropEvent) {
        if label == "main" {
            if let DragDropEvent::Drop { paths, .. } = drop {
                if let Ok(mut slot) = self.0.lock() {
                    *slot = (paths.len() == 1).then(|| (paths[0].clone(), Instant::now()));
                }
            }
        }
    }
}

fn error() -> AppError {
    AppError::new(
        "character_image",
        "请拖入一张不超过 12 MB 的 PNG、JPEG 或 WebP 图片。",
    )
}

// The webview can only consume a file just dropped into the main window.
#[tauri::command]
pub async fn character_drop_image(
    path: PathBuf,
    state: State<'_, DroppedImage>,
) -> Result<String, AppError> {
    let (dropped, time) = state
        .0
        .lock()
        .map_err(|_| error())?
        .take()
        .ok_or_else(error)?;
    if dropped != path || time.elapsed().as_secs() > 10 {
        return Err(error());
    }
    tauri::async_runtime::spawn_blocking(move || {
        const MAX: u64 = 12 * 1024 * 1024;
        if !dropped.is_file() {
            return Err(error());
        }
        let mut bytes = Vec::new();
        std::fs::File::open(dropped)
            .map_err(|_| error())?
            .take(MAX + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| error())?;
        if bytes.len() as u64 > MAX {
            return Err(error());
        }
        let mime = match image::guess_format(&bytes) {
            Ok(image::ImageFormat::Png) => "image/png",
            Ok(image::ImageFormat::Jpeg) => "image/jpeg",
            Ok(image::ImageFormat::WebP) => "image/webp",
            _ => return Err(error()),
        };
        Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
    })
    .await
    .map_err(|_| error())?
}
