use crate::commands::{run, LibraryState};
use base64::{engine::general_purpose::STANDARD, Engine};
use discatelier_contracts::{AppError, MAX_COVER_BYTES};
use image::{
    codecs::png::PngEncoder, DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader,
    Limits,
};
use std::{
    io::{BufWriter, Cursor, Write},
    path::Path,
};
use tauri_plugin_dialog::DialogExt;

struct CoverFile<'a> {
    format: ImageFormat,
    base64: &'a str,
}

impl<'a> CoverFile<'a> {
    fn parse(url: &'a str) -> Result<Self, AppError> {
        let (header, base64) = url
            .split_once(',')
            .ok_or_else(|| AppError::new("cover", "封面资料无效。"))?;
        let format = match header {
            "data:image/png;base64" => ImageFormat::Png,
            "data:image/jpeg;base64" => ImageFormat::Jpeg,
            "data:image/webp;base64" => ImageFormat::WebP,
            _ => return Err(AppError::new("cover", "此图片格式无法导出。")),
        };
        Ok(Self { format, base64 })
    }

    fn suggested_name(prefix: &str, title: &str) -> String {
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
            format!("{prefix}.png")
        } else {
            format!("{prefix} - {name}.png")
        }
    }

    fn write(&self, path: &Path) -> Result<(), AppError> {
        let extension = path.extension().and_then(|value| value.to_str());
        if !extension.is_some_and(|ext| ext.eq_ignore_ascii_case("png")) {
            return Err(AppError::new("cover", "请使用 .png 文件扩展名。"));
        }
        let invalid = || AppError::new("cover", "图片损坏、格式不符或尺寸过大，无法导出。");
        if self.base64.len() > (MAX_COVER_BYTES as usize).div_ceil(3) * 4 {
            return Err(invalid());
        }
        let bytes = STANDARD.decode(self.base64).map_err(|_| invalid())?;
        if image::guess_format(&bytes).ok() != Some(self.format) {
            return Err(invalid());
        }
        let save_error = || AppError::new("cover", "无法保存图片，请检查目录权限和磁盘空间。");
        let parent = path.parent().ok_or_else(save_error)?;
        let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| save_error())?;
        {
            let mut output = BufWriter::new(file.as_file_mut());
            self.write_png(&bytes, &mut output)
                .map_err(|err| match err {
                    image::ImageError::IoError(_) => save_error(),
                    _ => invalid(),
                })?;
            output.flush().map_err(|_| save_error())?;
        }
        file.persist(path).map_err(|_| save_error())?;
        Ok(())
    }

    fn write_png(&self, bytes: &[u8], output: &mut impl Write) -> image::ImageResult<()> {
        let mut reader = ImageReader::with_format(Cursor::new(bytes), self.format);
        let mut limits = Limits::default();
        limits.max_image_width = Some(8192);
        limits.max_image_height = Some(8192);
        limits.max_alloc = Some(128 * 1024 * 1024);
        reader.limits(limits.clone());
        if self.format == ImageFormat::Png {
            reader.decode()?;
            output.write_all(bytes)?;
            return Ok(());
        }

        // Reading metadata requires the decoder directly. Reserve the pixel buffer as ImageReader::decode does.
        let mut decoder = reader.into_decoder()?;
        limits.reserve(decoder.total_bytes())?;
        let orientation = decoder.orientation()?;
        let profile = decoder.icc_profile()?;
        let mut pixels = DynamicImage::from_decoder(decoder)?;
        pixels.apply_orientation(orientation);
        let mut encoder = PngEncoder::new(output);
        if let Some(profile) = profile {
            encoder
                .set_icc_profile(profile)
                .map_err(image::ImageError::Unsupported)?;
        }
        pixels.write_with_encoder(encoder)
    }
}

fn save_png(
    window: &tauri::WebviewWindow,
    url: &str,
    title: &str,
    prefix: &str,
    dialog_title: &str,
) -> Result<bool, AppError> {
    let image = CoverFile::parse(url)?;
    let selected = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(dialog_title)
        .set_file_name(CoverFile::suggested_name(prefix, title))
        .add_filter("PNG", &["png"])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(false);
    };
    let path = selected
        .into_path()
        .map_err(|_| AppError::new("cover", "无法使用选择的保存位置。"))?;
    image.write(&path)?;
    Ok(true)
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
        save_png(&window, &url, &title, "封面", "下载封面")
    })
    .await
    .map_err(|_| AppError::new("cover", "封面导出未完成，请重试。"))?
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageSource {
    AssetId(String),
    DataUrl(String),
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageKind {
    Disc,
    Attachment,
}

#[tauri::command]
pub async fn library_export_image(
    state: tauri::State<'_, LibraryState>,
    window: tauri::WebviewWindow,
    source: ImageSource,
    kind: ImageKind,
    title: String,
) -> Result<bool, AppError> {
    let data_url = match source {
        ImageSource::AssetId(id) => {
            run(state.inner().clone(), move |service| service.cover(id)).await?
        }
        ImageSource::DataUrl(url) => url,
    };
    let (prefix, dialog) = match kind {
        ImageKind::Disc => ("碟面", "导出碟面"),
        ImageKind::Attachment => ("附件", "下载附件图"),
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_png(&window, &data_url, &title, prefix, dialog)
    })
    .await
    .map_err(|_| AppError::new("cover", "图片导出未完成，请重试。"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_one_image_source_for_saved_artwork_or_drafts() {
        use serde_json::{from_value, json};
        assert!(matches!(
            from_value::<ImageSource>(json!({"assetId": "photo"})),
            Ok(ImageSource::AssetId(id)) if id == "photo"
        ));
        assert!(matches!(
            from_value::<ImageSource>(json!({"dataUrl": "draft"})),
            Ok(ImageSource::DataUrl(url)) if url == "draft"
        ));
        assert!(from_value::<ImageSource>(json!({"assetId":"a","dataUrl":"b"})).is_err());
        assert!(matches!(
            from_value::<ImageKind>(json!("attachment")),
            Ok(ImageKind::Attachment)
        ));
        assert!(matches!(
            from_value::<ImageKind>(json!("disc")),
            Ok(ImageKind::Disc)
        ));
    }

    fn sample(format: ImageFormat) -> Vec<u8> {
        let pixels = image::RgbaImage::from_fn(3, 2, |x, y| {
            image::Rgba([x as u8 * 90, y as u8 * 120, 70, [0, 128, 255][x as usize]])
        });
        let image = DynamicImage::ImageRgba8(pixels);
        let image = if format == ImageFormat::Jpeg {
            DynamicImage::ImageRgb8(image.into_rgb8())
        } else {
            image
        };
        let mut data = Cursor::new(Vec::new());
        image.write_to(&mut data, format).unwrap();
        data.into_inner()
    }

    #[test]
    fn always_suggests_png_for_covers_and_disc_faces() {
        assert_eq!(
            CoverFile::suggested_name("封面", "作品 / Vol. 1?"),
            "封面 - 作品 _ Vol. 1_.png"
        );
        assert_eq!(CoverFile::suggested_name("碟面", "  "), "碟面.png");
    }

    #[test]
    fn exports_png_without_resizing_or_losing_alpha() {
        let dir = tempfile::tempdir().unwrap();
        for (kind, format) in [
            ("png", ImageFormat::Png),
            ("jpeg", ImageFormat::Jpeg),
            ("webp", ImageFormat::WebP),
        ] {
            let input = sample(format);
            let url = format!("data:image/{kind};base64,{}", STANDARD.encode(&input));
            let path = dir.path().join(format!("{kind}.png"));
            CoverFile::parse(&url).unwrap().write(&path).unwrap();
            let saved = std::fs::read(path).unwrap();
            assert_eq!(image::guess_format(&saved).unwrap(), ImageFormat::Png);
            assert_eq!(
                image::load_from_memory(&saved).unwrap().to_rgba8(),
                image::load_from_memory(&input).unwrap().to_rgba8()
            );
            if format == ImageFormat::Png {
                assert_eq!(input, saved);
            }
        }
    }

    #[test]
    fn leaves_the_destination_intact_when_the_extension_or_data_is_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let png = STANDARD.encode(sample(ImageFormat::Png));
        for (name, url) in [
            ("cover.jpeg", format!("data:image/png;base64,{png}")),
            ("cover.png", format!("data:image/jpeg;base64,{png}")),
            ("cover.png", "data:image/png;base64,iVBORw0KGgo=".to_owned()),
            ("cover.png", "data:image/png;base64,invalid!".to_owned()),
        ] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"previous").unwrap();
            assert!(CoverFile::parse(&url).unwrap().write(&path).is_err());
            assert_eq!(std::fs::read(&path).unwrap(), b"previous");
        }
    }
}
