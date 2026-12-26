use super::{
    download::{Download, DownloadSource},
    error, Jobs,
};
use crate::data_location::DataLocation;
use discatelier_contracts::AppError;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

use super::catalog::{Model, MODELS};
#[derive(Clone, Serialize, Deserialize)]
pub struct Preferences {
    #[serde(default, rename = "downloadSource")]
    pub download_source: DownloadSource,
    pub model: String,
    pub language: String,
    pub bilingual: bool,
    #[serde(default, rename = "voiceDetection")]
    pub voice_detection: bool,
    #[serde(default, rename = "discReadAhead")]
    pub disc_read_ahead: bool,
    #[serde(default)]
    pub progressive: bool,
    #[serde(default, rename = "translationProvider")]
    pub translation_provider: super::translation::Provider,
    #[serde(default)]
    pub appearance: super::appearance::Appearance,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            download_source: DownloadSource::default(),
            model: "base".into(),
            language: "ja".into(),
            bilingual: true,
            voice_detection: false,
            disc_read_ahead: false,
            progressive: false,
            translation_provider: Default::default(),
            appearance: Default::default(),
        }
    }
}
pub(super) fn model(id: &str) -> Result<&'static Model, AppError> {
    MODELS
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| error("请选择列表中的听译模型。"))
}
fn validate(p: &Preferences) -> Result<(), AppError> {
    model(&p.model)?;
    p.appearance.validate()?;
    if !["ja", "en", "zh", "auto"].contains(&p.language.as_str()) {
        return Err(error("不支持所选识别语言。"));
    }
    Ok(())
}
pub fn read(root: &Path) -> Result<Preferences, AppError> {
    match std::fs::read(root.join("subtitle-settings.json")) {
        Ok(bytes) => {
            let p = serde_json::from_slice(&bytes).map_err(|_| error("字幕设置格式错误。"))?;
            validate(&p)?;
            Ok(p)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Preferences::default()),
        Err(_) => Err(error("无法读取字幕设置。")),
    }
}
pub(super) fn path(root: &Path, m: &Model) -> PathBuf {
    root.join("whisper-models").join(m.primary_file())
}
pub(super) fn installed(root: &Path, m: &Model) -> bool {
    let dir = root.join("whisper-models");
    m.assets().iter().all(|asset| asset.present(&dir))
        && (m.backend() != super::catalog::Backend::Qwen || super::qwen_runtime::installed(&dir))
}
pub fn selected(root: &Path, p: &Preferences) -> Result<PathBuf, AppError> {
    let m = model(&p.model)?;
    if !installed(root, m) {
        return Err(error("请在设置 → 视频字幕 → 听译模型中下载所选模型。"));
    }
    Ok(path(root, m))
}
#[derive(Serialize)]
pub struct Status {
    preferences: Preferences,
    models: &'static [Model],
    installed: Vec<&'static str>,
    incomplete: Vec<&'static str>,
}
#[tauri::command]
pub fn subtitle_settings(directory: tauri::State<'_, DataLocation>) -> Result<Status, AppError> {
    let mut ready = Vec::new();
    let mut incomplete = Vec::new();
    let dir = directory.0.join("whisper-models");
    for m in MODELS {
        if installed(&directory.0, m) {
            ready.push(m.id);
        } else if m
            .assets()
            .iter()
            .any(|asset| dir.join(&asset.name).is_file())
        {
            incomplete.push(m.id);
        }
    }
    Ok(Status {
        preferences: read(&directory.0)?,
        models: MODELS,
        installed: ready,
        incomplete,
    })
}
#[tauri::command]
pub fn subtitle_settings_save(
    directory: tauri::State<'_, DataLocation>,
    preferences: Preferences,
) -> Result<(), AppError> {
    validate(&preferences)?;
    let err = || error("无法保存字幕设置。");
    let mut file = tempfile::NamedTempFile::new_in(&directory.0).map_err(|_| err())?;
    serde_json::to_writer(file.as_file_mut(), &preferences).map_err(|_| err())?;
    file.persist(directory.0.join("subtitle-settings.json"))
        .map_err(|_| err())?;
    Ok(())
}
#[tauri::command]
pub fn subtitle_uninstall(
    directory: tauri::State<'_, DataLocation>,
    state: tauri::State<'_, Download>,
    jobs: tauri::State<'_, Jobs>,
    analysis: tauri::State<'_, crate::concert::analysis::Analysis>,
    id: String,
) -> Result<(), AppError> {
    let m = model(&id)?;
    let _operation = state.lock()?;
    if analysis.uses_model(&id) {
        return Err(error("这个模型正在识曲，请先关闭歌词辅助。"));
    }
    let active = jobs.0.lock().map_err(|_| error("字幕服务不可用。"))?;
    if active.as_ref().is_some_and(|job| job.model_id == id) {
        return Err(error("这个模型正在生成字幕，请先关闭 AI 字幕。"));
    }
    if m.backend() == super::catalog::Backend::Qwen {
        super::qwen_runtime::uninstall(&directory.0.join("whisper-models"))?;
    }
    for asset in m.assets() {
        match std::fs::remove_file(directory.0.join("whisper-models").join(asset.name)) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(error("无法卸载模型，请检查文件是否被占用。")),
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn subtitle_import(
    directory: tauri::State<'_, DataLocation>,
    state: tauri::State<'_, Download>,
    id: String,
    file: String,
) -> Result<(), AppError> {
    let m = model(&id)?;
    let _operation = state.lock()?;
    let target = path(&directory.0, m);
    tauri::async_runtime::spawn_blocking(move || {
        let assets = m.assets();
        if assets.len() != 1 {
            return Err(error("请使用下载按钮获取此模型及其运行组件。"));
        }
        let mut input = std::fs::File::open(file).map_err(|_| error("无法读取模型文件。"))?;
        if input
            .metadata()
            .map_err(|_| error("无法读取模型大小。"))?
            .len()
            != m.bytes
        {
            return Err(error(format!("请选择所选版本的 ggml-{}.bin。", m.id)));
        }
        let dir = target.parent().unwrap();
        std::fs::create_dir_all(dir).map_err(|_| error("无法创建模型目录。"))?;
        let mut out =
            tempfile::NamedTempFile::new_in(dir).map_err(|_| error("无法写入模型目录。"))?;
        let mut buf = vec![0; 256 * 1024];
        let mut hash = Sha256::new();
        let mut size = 0;
        loop {
            let n = input.read(&mut buf).map_err(|_| error("读取模型中断。"))?;
            if n == 0 {
                break;
            }
            size += n as u64;
            if size > m.bytes {
                return Err(error("模型大小校验失败。"));
            }
            hash.update(&buf[..n]);
            out.write_all(&buf[..n])
                .map_err(|_| error("保存模型失败，请检查磁盘空间。"))?;
        }
        if size != m.bytes || format!("{:x}", hash.finalize()) != assets[0].sha {
            return Err(error("模型 SHA-256 不匹配，请选择官方多语言模型。"));
        }
        out.persist(target).map_err(|_| error("无法保存模型。"))?;
        Ok(())
    })
    .await
    .map_err(|_| error("模型导入中断。"))?
}
