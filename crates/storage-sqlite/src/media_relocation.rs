//! Identify the external files without copying them into a collection snapshot.
use crate::local_media::error;
use discatelier_contracts::{
    AppError, MediaIdentity, RelocationReport, StoredMedia, UnresolvedMedia,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
};

pub const MEDIA_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "m4v", "ts", "m2ts", "webm", "wmv", "flv", "mpg", "mpeg", "mp3",
    "flac", "wav", "m4a", "aac", "ogg", "opus", "ape", "wv",
];
fn absolute_file_path(p: &Path) -> bool {
    #[cfg(windows)]
    if !matches!(p.components().next(),Some(Component::Prefix(v)) if matches!(v.kind(),std::path::Prefix::Disk(_)|std::path::Prefix::UNC(_,_)|std::path::Prefix::VerbatimDisk(_)|std::path::Prefix::VerbatimUNC(_,_)))
    {
        return false;
    }
    p.is_absolute()
        && !p.components().any(|c| matches!(c, Component::ParentDir))
        && !p.as_os_str().as_encoded_bytes().contains(&0)
}
pub fn is_lyrics_path(p: &Path) -> bool {
    absolute_file_path(p) && p.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lrc"))
}
pub fn is_media_path(p: &Path) -> bool {
    absolute_file_path(p)
        && p.extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| MEDIA_EXTENSIONS.iter().any(|v| ext.eq_ignore_ascii_case(v)))
}
pub fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|v| v.to_str())
        .is_some_and(|ext| {
            [
                "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "ape", "wv",
            ]
            .iter()
            .any(|x| ext.eq_ignore_ascii_case(x))
        })
}
// Hash all bytes of small files. For large media use equally spaced samples so moving a
// movie library does not require rereading terabytes to build or verify its identity.
pub fn identify(path: &Path) -> Option<MediaIdentity> {
    if !is_media_path(path) {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() {
        return None;
    }
    let size = meta.len();
    const BLOCK: u64 = 64 * 1024;
    let mut hash = Sha256::new();
    hash.update(size.to_le_bytes());
    let mut buf = vec![0u8; BLOCK as usize];
    if size <= 3 * BLOCK {
        let mut left = size as usize;
        while left > 0 {
            let n = left.min(buf.len());
            file.read_exact(&mut buf[..n]).ok()?;
            hash.update(&buf[..n]);
            left -= n;
        }
    } else {
        for offset in [0, (size - BLOCK) / 2, size - BLOCK] {
            file.seek(SeekFrom::Start(offset)).ok()?;
            file.read_exact(&mut buf).ok()?;
            hash.update(&buf);
        }
    }
    Some(MediaIdentity {
        size: i64::try_from(size).ok()?,
        fingerprint: format!("{:x}", hash.finalize()),
    })
}

fn common_tail(a: &Path, b: &Path) -> usize {
    a.components()
        .rev()
        .zip(b.components().rev())
        .take_while(|(a, b)| matches!((a,b),(Component::Normal(x),Component::Normal(y)) if x==y))
        .count()
}
fn best<'a>(
    original: &Path,
    files: &'a [PathBuf],
    verified: bool,
) -> Result<&'a Path, &'static str> {
    if files.is_empty() {
        return Err("未找到对应文件");
    }
    if verified && files.len() == 1 {
        return Ok(&files[0]);
    }
    let mut sorted: Vec<_> = files
        .iter()
        .map(|p| (common_tail(original, p), p))
        .collect();
    sorted.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    if sorted[0].0 >= 2 && sorted.get(1).is_none_or(|v| v.0 < sorted[0].0) {
        return Ok(sorted[0].1);
    }
    Err(if files.len() > 1 {
        "有多个匹配文件"
    } else {
        "缺少文件指纹，请核对文件"
    })
}
struct Index {
    skipped: usize,
    fingerprints: HashMap<(bool, String), Vec<PathBuf>>,
    names: HashMap<std::ffi::OsString, Vec<PathBuf>>,
}
impl Index {
    fn scan(root: Option<&Path>, rows: &[StoredMedia]) -> Result<Self, AppError> {
        let mut index = Self {
            skipped: 0,
            fingerprints: HashMap::new(),
            names: HashMap::new(),
        };
        let Some(root) = root else { return Ok(index) };
        if !root.is_absolute() || !root.is_dir() {
            return Err(error("请选择可访问的媒体文件夹。"));
        }
        if rows.is_empty() { return Ok(index); }
        let signatures: HashSet<_> = rows
            .iter()
            .filter_map(|r| r.identity.as_ref().map(|v| v.fingerprint.as_str()))
            .collect();
        let sizes: HashSet<_> = rows
            .iter()
            .filter_map(|r| r.identity.as_ref().map(|v| v.size as u64))
            .collect();
        let names: HashSet<_> = rows
            .iter()
            .filter(|r| r.identity.is_none())
            .filter_map(|r| Path::new(&r.binding.path).file_name())
            .collect();
        let mut dirs = vec![root.to_owned()];
        while let Some(dir) = dirs.pop() {
            let entries = match fs::read_dir(&dir) {
                Ok(entries) => entries,
                Err(_) if dir == root => return Err(error("无法读取所选媒体目录。")),
                Err(_) => { index.skipped += 1; continue; }
            };
            for entry in entries {
                let entry = entry.map_err(|_| error("目录内容发生变化，请重新扫描。"))?;
                let kind = entry
                    .file_type()
                    .map_err(|_| error("无法检查目录中的文件。"))?;
                if kind.is_symlink() {
                    continue;
                }
                let path = entry.path();
                if kind.is_dir() {
                    #[cfg(windows)]
                    {
                        use std::os::windows::fs::MetadataExt;
                        let Ok(metadata) = entry.metadata() else { index.skipped += 1; continue; };
                        if metadata.file_attributes() & 0x400 != 0
                        {
                            continue;
                        }
                    }
                    dirs.push(path);
                    continue;
                }
                if !kind.is_file() || !is_media_path(&path) {
                    continue;
                }
                let name = entry.file_name();
                if names.contains(name.as_os_str()) {
                    index.names.entry(name).or_default().push(path.clone());
                }
                if entry
                    .metadata()
                    .ok()
                    .is_some_and(|m| sizes.contains(&m.len()))
                {
                    if let Some(id) = identify(&path) {
                        if signatures.contains(id.fingerprint.as_str()) {
                            index
                                .fingerprints
                                .entry((is_audio(&path), id.fingerprint))
                                .or_default()
                                .push(path);
                        }
                    }
                }
            }
        }
        Ok(index)
    }
}

type Choice = Result<(String, MediaIdentity), &'static str>;

pub fn plan(
    rows: &[StoredMedia],
    root: Option<&Path>,
) -> Result<(Vec<StoredMedia>, RelocationReport), AppError> {
    let index = Index::scan(root, rows)?;
    let mut choices = BTreeMap::<String, Choice>::new();
    let mut labels = HashMap::new();
    let mut files = BTreeMap::<&str, Option<&MediaIdentity>>::new();
    let mut inconsistent = HashSet::new();
    for row in rows {
        let path = row.binding.path.as_str();
        labels.entry(path).or_insert(&row.binding.label);
        let id = files.entry(path).or_default();
        if let (Some(first), Some(next)) = (*id, row.identity.as_ref()) {
            if first != next {
                inconsistent.insert(path);
            }
        } else if id.is_none() {
            *id = row.identity.as_ref();
        }
    }
    for (old, expected) in files {
        if inconsistent.contains(old) {
            choices.insert(old.to_owned(), Err("同一路径保存了不同的文件指纹"));
            continue;
        }
        let original = Path::new(old);
        let found = (|| {
            // A selected root takes priority when the old disk is also plugged in.
            if let Some(root) = root {
                let paths = if let Some(id) = expected {
                    index
                        .fingerprints
                        .get(&(is_audio(original), id.fingerprint.clone()))
                } else {
                    original.file_name().and_then(|n| index.names.get(n))
                };
                if let Some(paths) = paths {
                    let exact = paths.iter().find(|p| p.as_path() == original);
                    let path = if let Some(exact) = exact {
                        exact.as_path()
                    } else {
                        best(original, paths, expected.is_some())?
                    };
                    let id = identify(path).ok_or("文件无法读取")?;
                    if expected.is_some_and(|v| v != &id) {
                        return Err("扫描时文件已改变");
                    }
                    return Ok((path.to_string_lossy().into_owned(), id));
                }
                if original.starts_with(root) {
                    return Err("未找到对应文件");
                }
            }
            // Only contact a network share when the user explicitly selects it.
            if old.starts_with(r"\\") {
                return Err("请选择文件所在的网络目录");
            }
            let id = identify(original).ok_or("原路径不可用")?;
            if expected.is_some_and(|v| v != &id) {
                return Err("原路径的文件内容已改变");
            }
            Ok((old.to_owned(), id))
        })();
        choices.insert(old.to_owned(), found);
    }
    // Do not collapse two different file links on one collection into the same row.
    let prior: HashSet<_> = rows
        .iter()
        .map(|r| (&r.binding.copy_id, &r.binding.path))
        .collect();
    let mut assigned = HashMap::<(&String, &String), Vec<&str>>::new();
    let mut collisions = HashSet::new();
    for row in rows {
        let old = &row.binding.path;
        if let Ok((new, _)) = &choices[old] {
            if new != old && prior.contains(&(&row.binding.copy_id, new)) {
                collisions.insert(old.clone());
            }
            assigned
                .entry((&row.binding.copy_id, new))
                .or_default()
                .push(old);
        }
    }
    for names in assigned.values().filter(|v| v.len() > 1) {
        for name in names {
            collisions.insert((*name).to_owned());
        }
    }
    for old in collisions {
        choices.insert(old, Err("与同一收藏的另一条关联冲突"));
    }
    let mut after = rows.to_vec();
    for row in &mut after {
        match &choices[&row.binding.path] {
            Ok((new, id)) => {
                row.binding.path = new.clone();
                row.identity = Some(id.clone());
                row.pending = false;
            }
            Err(_) => row.pending = true,
        }
    }
    let mut report = RelocationReport { skipped_directories: index.skipped, ..Default::default() };
    for (path, choice) in choices {
        match choice {
            Ok(_) => report.located += 1,
            Err(reason) => report.unresolved.push(UnresolvedMedia {
                label: labels[path.as_str()].clone(),
                path,
                reason: reason.into(),
            }),
        }
    }
    Ok((after, report))
}

pub fn manual(rows: &[StoredMedia], old: &str, new: &Path) -> Result<Vec<StoredMedia>, AppError> {
    let id = identify(new).ok_or_else(|| error("请选择可读取的音频或视频文件。"))?;
    if is_audio(Path::new(old)) != is_audio(new) {
        return Err(error("请选择相同类型的媒体文件。"));
    }
    let mut after = rows.to_vec();
    let mut changed = false;
    for row in &mut after {
        if row.binding.path == old && row.pending {
            row.binding.path = new.to_string_lossy().into_owned();
            row.identity = Some(id.clone());
            row.pending = false;
            changed = true;
        }
    }
    if !changed {
        return Err(error("该文件的关联已改变，请重新检查。"));
    }
    let mut distinct = HashSet::new();
    if !after
        .iter()
        .all(|r| distinct.insert((&r.binding.copy_id, &r.binding.path)))
    {
        return Err(error("这个文件已关联到该收藏的其他条目。"));
    }
    Ok(after)
}
