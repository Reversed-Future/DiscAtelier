use crate::commands::{run, LibraryState};
use discatelier_contracts::AppError;
use image::{
    codecs::{jpeg::JpegEncoder, png::PngEncoder},
    DynamicImage, ImageDecoder, ImageEncoder, ImageReader, Limits,
};
use std::io::Cursor;
use tauri::ipc::Response;

// A sleeve is at most 410 CSS pixels across. Keep headroom for scaled displays.
const EDGE: u32 = 768;

#[tauri::command]
pub async fn library_shelf_cover(
    state: tauri::State<'_, LibraryState>,
    asset_id: String,
) -> Result<Response, AppError> {
    let bytes = run(state.inner().clone(), move |service| {
        service.cover_bytes(asset_id)
    })
    .await?;
    // Neither decoding nor resampling should block other collection queries.
    tauri::async_runtime::spawn_blocking(move || {
        preview(bytes)
            .map(Response::new)
            .map_err(|_| AppError::new("cover", "无法生成封面预览。"))
    })
    .await
    .map_err(|_| AppError::new("internal", "封面预览任务未完成。"))?
}

fn preview(bytes: Vec<u8>) -> image::ImageResult<Vec<u8>> {
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let mut reader = ImageReader::new(Cursor::new(&bytes)).with_guessed_format()?;
    reader.limits(limits.clone());
    let mut decoder = reader.into_decoder()?;
    let (w, h) = decoder.dimensions();
    if w.max(h) <= EDGE {
        drop(decoder);
        return Ok(bytes);
    }
    limits.reserve(decoder.total_bytes())?;
    let orientation = decoder.orientation()?;
    let profile = decoder.icc_profile()?;
    let mut small = DynamicImage::from_decoder(decoder)?.thumbnail(EDGE, EDGE);
    small.apply_orientation(orientation);
    let mut output = Vec::new();
    if small.color().has_alpha() {
        let mut encoder = PngEncoder::new(&mut output);
        if let Some(profile) = profile {
            encoder
                .set_icc_profile(profile)
                .map_err(image::ImageError::Unsupported)?;
        }
        small.write_with_encoder(encoder)?;
    } else {
        let mut encoder = JpegEncoder::new_with_quality(&mut output, 92);
        if let Some(profile) = profile {
            encoder
                .set_icc_profile(profile)
                .map_err(image::ImageError::Unsupported)?;
        }
        small.write_with_encoder(encoder)?;
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{GenericImageView, ImageFormat};

    fn png(image: DynamicImage) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, ImageFormat::Png).unwrap();
        bytes.into_inner()
    }

    #[test]
    fn small_cover_is_not_recompressed() {
        let bytes = png(DynamicImage::new_rgb8(420, 420));
        assert_eq!(preview(bytes.clone()).unwrap(), bytes);
        assert!(preview(vec![0; 12]).is_err());
    }

    #[test]
    fn scales_portraits_and_preserves_alpha() {
        let bytes = preview(png(DynamicImage::new_rgba8(500, 1000))).unwrap();
        let result = image::load_from_memory(&bytes).unwrap();
        assert_eq!(result.dimensions(), (EDGE / 2, EDGE));
        assert_eq!(result.get_pixel(0, 0)[3], 0);
    }

    #[test]
    fn large_opaque_covers_use_jpeg() {
        let bytes = preview(png(DynamicImage::new_rgb8(1024, 1024))).unwrap();
        assert_eq!(image::guess_format(&bytes).unwrap(), ImageFormat::Jpeg);
        assert_eq!(
            image::load_from_memory(&bytes).unwrap().dimensions(),
            (EDGE, EDGE)
        );
    }
}
