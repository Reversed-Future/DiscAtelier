use super::{error, AppError};
use crate::{job::PlayerJob, transport::Ipc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Gain {
    #[default]
    No,
    Track,
    Album,
}
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Output {
    pub gapless: bool,
    pub replay_gain: Gain,
    pub exclusive: bool,
    pub device: String,
}
impl Default for Output {
    fn default() -> Self {
        Self {
            gapless: false,
            replay_gain: Gain::No,
            exclusive: false,
            device: "auto".into(),
        }
    }
}
impl Output {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.device != "auto"
            && !self
                .device
                .strip_prefix("wasapi/{")
                .and_then(|s| s.strip_suffix('}'))
                .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        {
            return Err(error("请选择有效的 WASAPI 设备。"));
        }
        Ok(())
    }
}
#[derive(Serialize, Deserialize, Debug)]
pub struct Device {
    pub name: String,
    pub description: String,
}

pub(super) fn runtime() -> Result<tokio::runtime::Runtime, AppError> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| error("无法启动音频线程。"))
}
pub fn devices(exe: &Path) -> Result<Vec<Device>, AppError> {
    runtime()?.block_on(async {
        let mut server = Server::open(exe, None).await?;
        server.devices().await
    })
}

pub(super) struct Server {
    pub ipc: Ipc,
    pub child: Child,
    _job: PlayerJob,
}
impl Server {
    pub async fn open(exe: &Path, config: Option<(&Output, u16, &str)>) -> Result<Self, AppError> {
        let pipe = format!(r"\\.\pipe\discatelier-music-{}", uuid::Uuid::new_v4());
        let mut cmd = Command::new(exe);
        cmd.creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .args([
                "--no-config",
                "--idle=yes",
                "--no-terminal",
                "--no-video",
                "--audio-display=no",
                "--no-autoload-files",
                "--no-load-scripts",
                "--access-references=no",
                "--media-controls=no",
                "--osc=no",
                "--no-ytdl",
                "--no-resume-playback",
                "--no-input-default-bindings",
                "--no-force-window",
                "--audio-fallback-to-null=no",
                "--audio-client-name=DiscAtelier",
            ])
            .arg(format!("--input-ipc-server={pipe}"));
        if let Some((output, volume, filter)) = config {
            let yn = |v| if v { "yes" } else { "no" };
            cmd.args([
                "--ao=wasapi",
                "--replaygain-clip=no",
                "--replaygain-fallback=0",
            ])
            .arg(format!("--volume={volume}"))
            .arg(format!("--audio-device={}", output.device))
            .arg(format!("--audio-exclusive={}", yn(output.exclusive)))
            .arg(format!("--gapless-audio={}", yn(output.gapless)))
            .arg(format!("--prefetch-playlist={}", yn(output.gapless)))
            .arg(match output.replay_gain {
                Gain::No => "--replaygain=no",
                Gain::Track => "--replaygain=track",
                Gain::Album => "--replaygain=album",
            });
            if !filter.is_empty() {
                cmd.arg(format!("--af={filter}"));
            }
        }
        let mut child = cmd
            .spawn()
            .map_err(|_| error("无法启动内置 MPV 音频输出。"))?;
        let job = PlayerJob::attach(&mut child)?;
        let start = Instant::now();
        loop {
            if let Ok(ipc) = Ipc::connect(&pipe) {
                return Ok(Self {
                    ipc,
                    child,
                    _job: job,
                });
            }
            if start.elapsed() > Duration::from_secs(4) || !matches!(child.try_wait(), Ok(None)) {
                return Err(error("内置 MPV 音频连接失败。"));
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    pub async fn devices(&mut self) -> Result<Vec<Device>, AppError> {
        let value = self
            .rpc(
                json!(["get_property", "audio-device-list"]),
                &mut Default::default(),
            )
            .await?;
        let mut devices: Vec<Device> =
            serde_json::from_value(value).map_err(|_| error("音频设备列表格式无效。"))?;
        devices.retain(|d| d.name.starts_with("wasapi/"));
        Ok(devices)
    }
    // Serialize mutations. Events interleaved with acknowledgements are replayed in order.
    pub async fn rpc(
        &mut self,
        cmd: Value,
        events: &mut std::collections::VecDeque<Value>,
    ) -> Result<Value, AppError> {
        self.ipc.ordered(100, cmd).await?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(3) {
            if let Some(v) = self.ipc.next().await? {
                if v["request_id"] == 100 {
                    if v["error"] != "success" {
                        return Err(error("MPV 未接受音频操作。"));
                    }
                    return Ok(v["data"].clone());
                }
                events.push_back(v);
            }
        }
        Err(error("MPV 音频操作超时。"))
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
