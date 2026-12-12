use super::{
    catalog::{QWEN_RUNTIME, RUNTIME_SHA},
    error,
};
use discatelier_contracts::AppError;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Seek},
    path::Path,
};

pub(super) const DIRECTORY: &str = "qwen-runtime-b13171";
const FILES: &[(&str, u64)] = &[
    ("LICENSE-LLVM-OpenMP", 19741),
    ("ggml-base.dll", 857600),
    ("ggml-cpu-alderlake.dll", 1521664),
    ("ggml-cpu-cannonlake.dll", 1756672),
    ("ggml-cpu-cascadelake.dll", 1726464),
    ("ggml-cpu-cooperlake.dll", 1735168),
    ("ggml-cpu-haswell.dll", 1528320),
    ("ggml-cpu-icelake.dll", 1735168),
    ("ggml-cpu-ivybridge.dll", 1393664),
    ("ggml-cpu-piledriver.dll", 1389056),
    ("ggml-cpu-sandybridge.dll", 1364992),
    ("ggml-cpu-sapphirerapids.dll", 2013696),
    ("ggml-cpu-skylakex.dll", 1747968),
    ("ggml-cpu-sse42.dll", 988160),
    ("ggml-cpu-x64.dll", 979968),
    ("ggml-cpu-zen4.dll", 1743872),
    ("ggml-vulkan.dll", 44141568),
    ("ggml.dll", 78848),
    ("libomp.dll", 856064),
    ("llama-common.dll", 8863744),
    ("llama-server-impl.dll", 10194432),
    ("llama-server.exe", 10240),
    ("llama.dll", 4367872),
    ("mtmd.dll", 3096064),
];
pub fn installed(root: &Path) -> bool {
    let dir = root.join(DIRECTORY);
    FILES.iter().all(|(name, bytes)| {
        dir.join(name)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == *bytes)
    })
}
pub fn install(root: &Path) -> Result<(), AppError> {
    let failure = |e: io::Error| error(format!("无法安装 Qwen 运行组件：{e}"));
    let mut file = fs::File::open(root.join(QWEN_RUNTIME)).map_err(failure)?;
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash).map_err(failure)?;
    if format!("{:x}", hash.finalize()) != RUNTIME_SHA {
        return Err(error("Qwen 运行组件校验失败，请卸载后重新下载。"));
    }
    file.rewind().map_err(failure)?;
    let dir = root.join(DIRECTORY);
    fs::create_dir_all(&dir).map_err(failure)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| error(e.to_string()))?;
    for (name, bytes) in FILES {
        let mut item = zip
            .by_name(name)
            .map_err(|_| error("Qwen 运行组件缺少文件。"))?;
        let mut out = tempfile::NamedTempFile::new_in(&dir).map_err(failure)?;
        if io::copy(&mut item, &mut out).map_err(failure)? != *bytes {
            return Err(error("Qwen 运行组件不完整。"));
        }
        out.persist(dir.join(name)).map_err(|e| failure(e.error))?;
    }
    Ok(())
}
pub fn uninstall(root: &Path) -> Result<(), AppError> {
    let dir = root.join(DIRECTORY);
    for (name, _) in FILES {
        if let Err(e) = fs::remove_file(dir.join(name)) {
            if e.kind() != io::ErrorKind::NotFound {
                return Err(error("无法卸载 Qwen 运行组件，请先结束听译和性能测试。"));
            }
        }
    }
    if let Err(e) = fs::remove_dir(dir) {
        if !matches!(
            e.kind(),
            io::ErrorKind::NotFound | io::ErrorKind::DirectoryNotEmpty
        ) {
            return Err(error("无法清理 Qwen 运行组件目录。"));
        }
    }
    Ok(())
}
