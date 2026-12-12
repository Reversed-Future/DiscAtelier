//! Launch the pinned optional Qwen runtime privately for one recognition session.
use super::{catalog::QWEN_AUDIO, timing::Cue};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use discatelier_netease_runtime::ChildProcessJob;
use serde_json::{json, Value};
use std::{
    net::TcpListener,
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

pub(super) struct Session {
    child: Child,
    _job: ChildProcessJob,
    client: reqwest::Client,
    url: String,
    key: String,
    prompt: String,
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Session {
    pub fn launch(model: &Path, lang: &str, gpu: bool, stop: &AtomicBool) -> Result<Self, String> {
        let runtime = model.with_file_name(super::qwen_runtime::DIRECTORY);
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let key = uuid::Uuid::new_v4().to_string();
        let mut command = Command::new(runtime.join("llama-server.exe"));
        command
            .current_dir(&runtime)
            .arg("-m")
            .arg(model)
            .arg("--mmproj")
            .arg(model.with_file_name(QWEN_AUDIO))
            .args([
                "--offline",
                "--no-webui",
                "--host",
                "127.0.0.1",
                "--port",
                &port.to_string(),
                "--api-key",
                &key,
                "-c",
                "4096",
                "--parallel",
                "1",
            ]);
        if gpu {
            command.args(["--device", "Vulkan0", "-ngl", "99"]);
        } else {
            command.args(["--device", "none", "-ngl", "0", "--no-mmproj-offload"]);
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(90))
            .build()
            .map_err(|e| e.to_string())?;
        drop(listener);
        let mut child = command
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let job = ChildProcessJob::attach(&child).map_err(|e| {
            let _ = child.kill();
            let _ = child.wait();
            e.message
        })?;
        let mut session = Self {
            child,
            _job: job,
            client,
            url: format!("http://127.0.0.1:{port}"),
            key,
            prompt: String::new(),
        };
        let start = Instant::now();
        while !stop.load(Ordering::Acquire) && start.elapsed() < Duration::from_secs(90) {
            if let Some(status) = session.child.try_wait().map_err(|e| e.to_string())? {
                return Err(format!("Qwen 启动失败（{status}）"));
            }
            let req = session
                .client
                .get(format!("{}/props", session.url))
                .bearer_auth(&session.key)
                .timeout(Duration::from_secs(2));
            if let Ok(props) = response(req, stop) {
                if let Some(marker) = props["media_marker"].as_str() {
                    let prefix = match lang {
                        "ja" => "language Japanese<asr_text>",
                        "zh" => "language Chinese<asr_text>",
                        "en" => "language English<asr_text>",
                        "auto" => "",
                        _ => return Err("不支持所选识别语言".into()),
                    };
                    session.prompt=format!("<|im_start|>system\n<|im_end|>\n<|im_start|>user\n{marker}<|im_end|>\n<|im_start|>assistant\n{prefix}");
                    return Ok(session);
                }
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        Err("Qwen 初始化超时或任务已取消".into())
    }
    pub fn recognize(
        &self,
        pcm: &[u8],
        offset: u32,
        start: u64,
        stop: &AtomicBool,
    ) -> Result<Vec<Cue>, String> {
        let skip = (offset as usize * 32).min(pcm.len());
        let audio = &pcm[skip..];
        if audio.is_empty() {
            return Ok(Vec::new());
        }
        let body = json!({
            "prompt": { "prompt_string": self.prompt, "multimodal_data": [STANDARD.encode(wav(audio))] },
            "temperature": 0, "n_predict": 192, "stream": false, "cache_prompt": false
        });
        let req = self
            .client
            .post(format!("{}/completion", self.url))
            .bearer_auth(&self.key)
            .header("Content-Type", "application/json")
            .body(body.to_string());
        let result = response(req, stop)?;
        let text = result["content"].as_str().ok_or("Qwen 未返回识别结果")?;
        let text = text
            .split_once("<asr_text>")
            .map_or(text, |(_, s)| s)
            .trim();
        if !text.chars().any(char::is_alphanumeric) {
            return Ok(Vec::new());
        }
        Ok(vec![Cue {
            start: start as f64 + skip as f64 / 32000.,
            end: start as f64 + pcm.len() as f64 / 32000.,
            text: text.into(),
            marks: vec![],
        }])
    }
}

fn response(req: reqwest::RequestBuilder, stop: &AtomicBool) -> Result<Value, String> {
    tauri::async_runtime::block_on(async {
        let call = async {
            let resp = req
                .send()
                .await
                .map_err(|e| e.without_url().to_string())?
                .error_for_status()
                .map_err(|e| e.without_url().to_string())?;
            serde_json::from_slice(&resp.bytes().await.map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())
        };
        tokio::pin!(call);
        loop {
            if stop.load(Ordering::Acquire) {
                return Err("任务取消".into());
            }
            tokio::select! {r=&mut call=>return r,_=tokio::time::sleep(Duration::from_millis(40))=>()}
        }
    })
}

fn wav(pcm: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend(b"RIFF");
    out.extend((36 + pcm.len() as u32).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(16000u32.to_le_bytes());
    out.extend(32000u32.to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend((pcm.len() as u32).to_le_bytes());
    out.extend(pcm);
    out
}
