use crate::{commands::LibraryState, local_files};
use discatelier_contracts::AppError;
use encoding_rs::{Encoding, GB18030};
use lofty::{config::ParseOptions, file::TaggedFileExt, probe::Probe, tag::ItemKey};
use serde::Serialize;
use std::{fs, io::Read, path::Path, sync::LazyLock};

const LIMIT: usize = 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "source", content = "text", rename_all = "camelCase")]
pub enum LocalLyrics {
    Sidecar(String),
    Embedded(String),
}

#[tauri::command]
pub async fn local_lyrics(
    state: tauri::State<'_, LibraryState>,
    copy_id: String,
    path: String,
) -> Result<Option<LocalLyrics>, AppError> {
    let binding = local_files::find(state.inner().clone(), copy_id, path).await?;
    if !local_files::is_audio(&binding.path) {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&binding.path)))
        .await
        .map_err(|_| AppError::new("local-lyrics", "无法读取本地歌词。"))
}

fn read(path: &Path) -> Option<LocalLyrics> {
    if let Some(text) = sidecar(&path.with_extension("lrc")) {
        return Some(LocalLyrics::Sidecar(text));
    }
    let options = ParseOptions::new()
        .read_properties(false)
        .read_cover_art(false);
    let file = Probe::open(path).ok()?.options(options).read().ok()?;
    for key in [ItemKey::Lyrics, ItemKey::UnsyncLyrics] {
        for tag in file.tags() {
            if let Some(text) = tag.get_strings(key).find(|text| usable(text)) {
                return Some(LocalLyrics::Embedded(text.to_owned()));
            }
        }
    }
    None
}

// Metadata and empty timing cues alone must not mask lyrics from the next source.
fn usable(text: &str) -> bool {
    static TAG: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"\[[^\]\r\n]*\]").unwrap());
    static STAMP: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"\[[0-9]+:([0-9]{2})(?:[.:][0-9]{1,3})?\]").unwrap());
    if text.len() > LIMIT || text.contains('\0') {
        return false;
    }
    let mut plain = false;
    let mut timed = false;
    for line in text.split(['\r', '\n']) {
        let content = !TAG.replace_all(line, "").trim().is_empty();
        let mut has_stamp = false;
        for stamp in STAMP.captures_iter(line) {
            has_stamp = true;
            if &stamp[1] < "60" {
                timed = true;
                if content {
                    return true;
                }
            }
        }
        plain |= content && !has_stamp;
    }
    plain && !timed
}

fn sidecar(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > LIMIT {
        return None;
    }
    let text = if let Some((encoding, skip)) = Encoding::for_bom(&bytes) {
        encoding
            .decode_without_bom_handling_and_without_replacement(&bytes[skip..])?
            .into_owned()
    } else if let Ok(text) = std::str::from_utf8(&bytes) {
        text.to_owned()
    } else {
        GB18030
            .decode_without_bom_handling_and_without_replacement(&bytes)?
            .into_owned()
    };
    usable(&text).then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_filename_precedes_embedded_and_invalid_files_fall_back() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("曲名.live.flac");
        // FLAC STREAMINFO and a final Vorbis comment block with one LYRICS field.
        let mut bytes = b"fLaC\x00\x00\x00\x22\x02\x40\x02\x40".to_vec();
        bytes.resize(42, 0);
        bytes.extend_from_slice(b"\x84\x00\x00\x22\x00\x00\x00\x00\x01\x00\x00\x00\x16\x00\x00\x00LYRICS=[00:01]embedded");
        fs::write(&audio, &bytes).unwrap();
        fs::write(dir.path().join("曲名.lrc"), "wrong version").unwrap();
        let embedded = Some(LocalLyrics::Embedded("[00:01]embedded".into()));
        assert_eq!(read(&audio), embedded);
        let lrc = dir.path().join("曲名.live.lrc");
        fs::write(&lrc, "\u{feff}[00:02]同名歌词").unwrap();
        assert_eq!(
            read(&audio),
            Some(LocalLyrics::Sidecar("[00:02]同名歌词".into()))
        );
        for invalid in [
            "",
            "[ti:title]\n[00:01] ",
            "[00:99]invalid",
            "binary\0",
            &"x".repeat(LIMIT + 1),
        ] {
            fs::write(&lrc, invalid).unwrap();
            assert_eq!(read(&audio), embedded);
        }
        assert_eq!(fs::read(&audio).unwrap(), bytes);
    }

    #[test]
    fn local_text_encodings_and_no_lyrics() {
        let dir = tempfile::tempdir().unwrap();
        let audio = dir.path().join("track.mp3");
        fs::write(&audio, b"").unwrap();
        assert_eq!(read(&audio), None);
        let lrc = audio.with_extension("lrc");
        let text = "第一句\r\n第二句";
        let utf16: Vec<_> = format!("\u{feff}{text}")
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        for bytes in [utf16, GB18030.encode(text).0.into_owned()] {
            fs::write(&lrc, bytes).unwrap();
            assert_eq!(read(&audio), Some(LocalLyrics::Sidecar(text.into())));
        }
    }
}
