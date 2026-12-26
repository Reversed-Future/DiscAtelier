use super::{github, github::error};
use discatelier_contracts::AppError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
use tempfile::NamedTempFile;

#[derive(Serialize, Deserialize)]
pub struct Receipt {
    #[serde(default)]
    pub channel: super::channel::UpdateChannel,
    pub release: github::Release,
    pub manifest: Value,
    pub compact: bool,
}
const MAX_HEADER: u64 = 3 * 1024 * 1024;
pub fn save(path: &Path, receipt: &Receipt, bytes: &[u8]) -> Result<(), AppError> {
    let header = serde_json::to_vec(receipt).map_err(|_| error("无法保存更新清单。"))?;
    let write = || -> std::io::Result<()> {
        let dir = path.parent().unwrap();
        fs::create_dir_all(dir)?;
        let mut tmp = NamedTempFile::new_in(dir)?;
        tmp.write_all(&(header.len() as u32).to_le_bytes())?;
        tmp.write_all(&header)?;
        tmp.write_all(bytes)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    };
    write().map_err(|_| error("无法保存下载的更新，请检查磁盘空间。"))
}
pub fn header(path: &Path) -> Option<(Receipt, fs::File, u64)> {
    let mut file = fs::File::open(path).ok()?;
    let mut length = [0; 4];
    file.read_exact(&mut length).ok()?;
    let length = u32::from_le_bytes(length) as u64;
    let size = file.metadata().ok()?.len().checked_sub(4 + length)?;
    if length > MAX_HEADER || size == 0 || size > github::MAX_PACKAGE {
        return None;
    }
    let mut data = vec![0; length as usize];
    file.read_exact(&mut data).ok()?;
    Some((serde_json::from_slice(&data).ok()?, file, size))
}
pub fn bytes(file: fs::File, size: u64) -> Result<Vec<u8>, AppError> {
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| error("无法读取下载的更新。"))?;
    if bytes.len() as u64 != size {
        return Err(error("下载文件不完整，请重新下载。"));
    }
    Ok(bytes)
}
