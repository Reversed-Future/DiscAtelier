use crate::commands::{run, LibraryState};
use base64::{engine::general_purpose::STANDARD, Engine};
use discatelier_contracts::AppError;
use std::{io::Write, path::Path};
use tauri_plugin_dialog::DialogExt;

struct CoverFile<'a> {
    format: &'static str,
    extensions: &'static [&'static str],
    base64: &'a str,
}

impl<'a> CoverFile<'a> {
    fn parse(url: &'a str) -> Result<Self, AppError> {
        let (header, base64) = url
            .split_once(',')
            .ok_or_else(|| AppError::new("cover", "封面资料无效。"))?;
        let (format, extensions): (_, &[_]) = match header {
            "data:image/png;base64" => ("PNG", &["png"]),
            "data:image/jpeg;base64" => ("JPEG", &["jpg", "jpeg"]),
            "data:image/webp;base64" => ("WebP", &["webp"]),
            _ => return Err(AppError::new("cover", "此封面格式无法导出。")),
        };
        Ok(Self {
            format,
            extensions,
            base64,
        })
    }

    fn suggested_name(&self, title: &str) -> String {
        self.suggested_name_with("封面", title)
    }

    fn suggested_name_with(&self, prefix: &str, title: &str) -> String {
        let name: String = title
            .chars()
            .take(100)
            .map(|c| {
                if c.is_control() || "<>:\"/\\|?*".contains(c) {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        let name = name.trim();
        if name.is_empty() {
            format!("{prefix}.{}", self.extensions[0])
        } else {
            format!("{prefix} - {name}.{}", self.extensions[0])
        }
    }

    fn write(&self, path: &Path) -> Result<(), AppError> {
        let extension = path.extension().and_then(|value| value.to_str());
        if !extension.is_some_and(|ext| {
            self.extensions
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        }) {
            return Err(AppError::new(
                "cover",
                format!("请使用与原图一致的 {} 文件扩展名。", self.format),
            ));
        }
        let bytes = STANDARD
            .decode(self.base64)
            .map_err(|_| AppError::new("cover", "封面资料无效。"))?;
        let save_error = || AppError::new("cover", "无法保存封面，请检查目录权限和磁盘空间。");
        let parent = path.parent().ok_or_else(save_error)?;
        let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| save_error())?;
        file.write_all(&bytes).map_err(|_| save_error())?;
        file.persist(path).map_err(|_| save_error())?;
        Ok(())
    }
}

#[tauri::command]
pub async fn library_export_cover(
    state: tauri::State<'_, LibraryState>,
    window: tauri::WebviewWindow,
    asset_id: String,
    title: String,
) -> Result<bool, AppError> {
    let url = run(state.inner().clone(), move |service| {
        service.cover(asset_id)
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        let cover = CoverFile::parse(&url)?;
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("下载封面")
            .set_file_name(cover.suggested_name(&title))
            .add_filter(cover.format, cover.extensions)
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let path = selected
            .into_path()
            .map_err(|_| AppError::new("cover", "无法使用选择的保存位置。"))?;
        cover.write(&path)?;
        Ok(true)
    })
    .await
    .map_err(|_| AppError::new("cover", "封面导出未完成，请重试。"))?
}

#[tauri::command]
pub async fn library_export_image(
    window: tauri::WebviewWindow,
    data_url: String,
    title: String,
) -> Result<bool, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let image = CoverFile::parse(&data_url)?;
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("导出碟面")
            .set_file_name(image.suggested_name_with("碟面", &title))
            .add_filter(image.format, image.extensions)
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(false);
        };
        let path = selected
            .into_path()
            .map_err(|_| AppError::new("disc", "无法使用选择的保存位置。"))?;
        image.write(&path)?;
        Ok(true)
    })
    .await
    .map_err(|_| AppError::new("disc", "碟面导出未完成，请重试。"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_the_stored_bytes_and_preserves_the_image_format() {
        let dir = tempfile::tempdir().unwrap();
        for (kind, extension) in [("png", "png"), ("jpeg", "jpg"), ("webp", "webp")] {
            let url = format!("data:image/{kind};base64,AAH+/w==");
            let cover = CoverFile::parse(&url).unwrap();
            let name = cover.suggested_name("作品 / Vol. 1?");
            assert_eq!(name, format!("封面 - 作品 _ Vol. 1_.{extension}"));
            let path = dir.path().join(name);
            cover.write(&path).unwrap();
            assert_eq!(std::fs::read(path).unwrap(), [0, 1, 254, 255]);
        }
    }

    #[test]
    fn leaves_the_destination_intact_when_the_extension_or_data_is_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cover.png");
        std::fs::write(&path, b"previous").unwrap();
        for url in [
            "data:image/jpeg;base64,AAH+/w==",
            "data:image/png;base64,invalid!",
        ] {
            assert!(CoverFile::parse(url).unwrap().write(&path).is_err());
            assert_eq!(std::fs::read(&path).unwrap(), b"previous");
        }
    }
}
