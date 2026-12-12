use super::{catalog::Backend, error, models, resident::Resident, Jobs};
use crate::data_location::DataLocation;
use discatelier_contracts::AppError;
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};
use tauri::Manager;

static ACTIVE: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    device: String,
    load_ms: u64,
    first_ms: u64,
    warm_ms: u64,
    seconds: u64,
}

fn measure(
    dir: &Path,
    model: &Path,
    backend: Backend,
    stop: &AtomicBool,
) -> Result<Report, AppError> {
    let pcm = if backend == Backend::Anime {
        include_bytes!("../../../../../crates/whisper-worker/fixtures/benchmark-ja.pcm").to_vec()
    } else {
        std::fs::read(dir.join("benchmark.pcm")).map_err(|_| error("缺少听译测试样本。"))?
    };
    if pcm.len() != 384000 {
        return Err(error("听译测试样本不完整。"));
    }
    let resident = Resident::new(backend);
    let begin = Instant::now();
    let first = resident.recognize(dir, model, "en", &pcm, 0, 0, stop)?;
    let first_ms = begin.elapsed().as_millis() as u64;
    let warm = resident.recognize(dir, model, "en", &pcm, 0, 12, stop)?;
    if first.device != warm.device || first.cues.is_empty() || warm.cues.is_empty() {
        return Err(error("识别设备发生变化或未返回对白，请重试。"));
    }
    Ok(Report {
        device: first.device,
        load_ms: first.load_ms,
        first_ms,
        warm_ms: warm.infer_ms,
        seconds: 12,
    })
}
#[tauri::command]
pub async fn subtitle_benchmark(
    app: tauri::AppHandle,
    directory: tauri::State<'_, DataLocation>,
    jobs: tauri::State<'_, Jobs>,
    downloads: tauri::State<'_, super::download::Download>,
    id: String,
) -> Result<Report, AppError> {
    let _model_files = downloads.lock()?;
    let dir = app
        .path()
        .resource_dir()
        .map_err(|_| error("无法定位字幕引擎。"))?
        .join("whisper");
    let mut p = models::read(&directory.0)?;
    p.model = id;
    let model = models::selected(&directory.0, &p)?;
    let backend = models::model(&p.model)?.backend();
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut active = ACTIVE.lock().map_err(|_| error("测试服务不可用。"))?;
        if active.is_some() {
            return Err(error("正在进行听译测试。"));
        }
        if jobs
            .0
            .lock()
            .map_err(|_| error("字幕服务不可用。"))?
            .is_some()
        {
            return Err(error("请先关闭正在运行的 AI 听译。"));
        }
        *active = Some(stop.clone());
    }
    let result =
        tauri::async_runtime::spawn_blocking(move || measure(&dir, &model, backend, &stop)).await;
    if let Ok(mut active) = ACTIVE.lock() {
        *active = None;
    }
    result.map_err(|_| error("性能测试中断。"))?
}
#[tauri::command]
pub fn subtitle_benchmark_cancel() {
    if let Ok(active) = ACTIVE.lock() {
        if let Some(stop) = active.as_ref() {
            stop.store(true, Ordering::Release);
        }
    }
}

#[test]
#[ignore = "requires staged speech workers and a local model"]
fn real_benchmark() {
    let dir = std::env::var_os("SUBTITLE_WORKERS").unwrap();
    let model = std::env::var_os("SUBTITLE_TEST_MODEL").unwrap();
    let id = std::env::var("SUBTITLE_TEST_ID").unwrap_or_else(|_| "base".into());
    let result = measure(
        Path::new(&dir),
        Path::new(&model),
        models::model(&id).unwrap().backend(),
        &AtomicBool::new(false),
    )
    .unwrap();
    println!("{result:?}");
}
