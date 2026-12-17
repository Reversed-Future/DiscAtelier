//! Optional local U²-Net-P foreground extraction. Only the model download uses HTTP.
use crate::data_location::DataLocation;
use base64::{engine::general_purpose::STANDARD, Engine};
use discatelier_contracts::AppError;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::State;

const URL: &str = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx";
const SHA256: &str = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8";
const SIZE: usize = 4_574_861;
const AREA: usize = 320 * 320;

fn model(root: &Path) -> PathBuf {
    root.join("models").join("accessories").join("u2netp.onnx")
}
fn error(message: impl Into<String>) -> AppError {
    AppError::new("accessory_mask", message.into())
}
fn verified(bytes: &[u8]) -> bool {
    bytes.len() == SIZE && format!("{:x}", Sha256::digest(bytes)) == SHA256
}
fn installed(path: &Path) -> bool {
    path.metadata().is_ok_and(|m| m.len() == SIZE as u64)
        && fs::read(path).is_ok_and(|b| verified(&b))
}

#[tauri::command]
pub async fn accessory_model_ready(directory: State<'_, DataLocation>) -> Result<bool, AppError> {
    let path = model(&directory.0);
    tauri::async_runtime::spawn_blocking(move || installed(&path))
        .await
        .map_err(|_| error("无法检查抠图模型。"))
}

async fn download(path: &Path) -> Result<(), AppError> {
    if installed(path) {
        return Ok(());
    }
    let network = |_: reqwest::Error| error("无法下载抠图模型，请检查网络后重试。");
    let mut response = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(network)?
        .get(URL)
        .send()
        .await
        .map_err(network)?
        .error_for_status()
        .map_err(network)?;
    let mut bytes = Vec::with_capacity(SIZE);
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > SIZE {
            return Err(error("抠图模型大小不符。"));
        }
        bytes.extend_from_slice(&chunk);
    }
    if !verified(&bytes) {
        return Err(error("抠图模型校验失败，请重试。"));
    }
    let io = |_: std::io::Error| error("无法保存抠图模型，请检查数据目录。");
    let folder = path.parent().ok_or_else(|| error("模型目录无效。"))?;
    fs::create_dir_all(folder).map_err(io)?;
    let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(io)?;
    temp.write_all(&bytes).map_err(io)?;
    temp.persist(path).map_err(|e| io(e.error))?;
    Ok(())
}

#[tauri::command]
pub async fn accessory_model_download(directory: State<'_, DataLocation>) -> Result<(), AppError> {
    download(&model(&directory.0)).await
}

#[cfg(windows)]
fn predict(path: &Path, input: &[f32]) -> Result<Vec<f32>, AppError> {
    use windows::{
        core::{Interface, HSTRING},
        Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        AI::MachineLearning::{
            LearningModel, LearningModelBinding, LearningModelSession, TensorFloat,
        },
    };
    fn run(path: &Path, input: &[f32]) -> windows::core::Result<Vec<f32>> {
        let model = LearningModel::LoadFromFilePath(&HSTRING::from(path.as_os_str()))?;
        let session = LearningModelSession::CreateFromModel(&model)?;
        let binding = LearningModelBinding::CreateFromSession(&session)?;
        let tensor = TensorFloat::CreateFromShapeArrayAndDataArray(&[1, 3, 320, 320], input)?;
        binding.Bind(&model.InputFeatures()?.GetAt(0)?.Name()?, &tensor)?;
        let result = session.Evaluate(&binding, &HSTRING::new())?;
        let output = result
            .Outputs()?
            .Lookup(&model.OutputFeatures()?.GetAt(0)?.Name()?)?
            .cast::<TensorFloat>()?;
        let mut values = vec![0.; AREA];
        let count = output.GetAsVectorView()?.GetMany(0, &mut values)?;
        values.truncate(count as usize);
        Ok(values)
    }
    // Initialize and balance WinRT on the same blocking worker.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }
        .map_err(|_| error("无法初始化 Windows 本地推理环境。"))?;
    let result = run(path, input);
    unsafe { RoUninitialize() };
    result.map_err(|e| {
        error(format!(
            "Windows 本地抠图失败（{}），可改用四角矫正。",
            e.code()
        ))
    })
}

#[cfg(not(windows))]
fn predict(_: &Path, _: &[f32]) -> Result<Vec<f32>, AppError> {
    Err(error("AI 抠图需要 Windows。"))
}

fn mask(path: &Path, rgb: &[u8]) -> Result<Vec<u8>, AppError> {
    if rgb.len() != AREA * 3 {
        return Err(error("抠图输入尺寸不符。"));
    }
    if !installed(path) {
        return Err(error("请先下载抠图模型。"));
    }
    // U²-Net-P preprocessing follows rembg's u2netp session (RGB, NCHW).
    let max = rgb.iter().copied().max().unwrap_or(0).max(1) as f32;
    let mut input = vec![0.; AREA * 3];
    for (i, pixel) in rgb.chunks_exact(3).enumerate() {
        for c in 0..3 {
            input[c * AREA + i] =
                (pixel[c] as f32 / max - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c];
        }
    }
    let values = predict(path, &input)?;
    let min = values.iter().copied().fold(f32::INFINITY, f32::min);
    let max = values.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    if values.len() != AREA || max - min < 0.05 || !values.iter().all(|v| v.is_finite()) {
        return Err(error("未识别到清晰主体，请尝试四角矫正。"));
    }
    Ok(values
        .into_iter()
        .map(|v| ((v - min) * 255. / (max - min)).round() as u8)
        .collect())
}

#[tauri::command]
pub async fn accessory_mask(
    directory: State<'_, DataLocation>,
    rgb: String,
) -> Result<String, AppError> {
    let path = model(&directory.0);
    tauri::async_runtime::spawn_blocking(move || {
        if rgb.len() != AREA * 4 {
            return Err(error("抠图输入尺寸不符。"));
        }
        let data = STANDARD.decode(rgb).map_err(|_| error("抠图输入无效。"))?;
        mask(&path, &data).map(|bytes| STANDARD.encode(bytes))
    })
    .await
    .map_err(|_| error("抠图未完成。"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_model_and_pixels() {
        assert!(!verified(&vec![0; SIZE]));
        assert!(mask(Path::new(""), &[]).is_err());
    }

    #[test]
    #[ignore = "Downloads the pinned model from the upstream release"]
    fn download_and_verify() {
        let root = tempfile::tempdir().unwrap();
        let path = model(root.path());
        tauri::async_runtime::block_on(download(&path)).unwrap();
        assert!(installed(&path));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Requires the downloaded U2NetP model and Windows ML"]
    fn local_inference() {
        let path = PathBuf::from(std::env::var_os("ACCESSORY_TEST_MODEL").unwrap());
        let mut rgb = vec![225; AREA * 3];
        for y in 0..320i32 {
            for x in 0..320i32 {
                if (x - 160).pow(2) + (y - 160).pow(2) < 90 * 90 {
                    let i = (y * 320 + x) as usize * 3;
                    rgb[i..i + 3].copy_from_slice(&[20, 94, 145]);
                }
            }
        }
        let alpha = mask(&path, &rgb).unwrap();
        assert!(alpha[160 * 320 + 160] > 200 && alpha[0] < 40);
    }
}
