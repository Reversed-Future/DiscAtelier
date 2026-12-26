use crate::catalog_lookup::Lookup;
use base64::Engine;
use discatelier_contracts::AppError;
use discatelier_integration_http::{endpoint, error};
use reqwest::{
    blocking::{Client, Response},
    redirect::Policy,
    StatusCode,
};
use std::{
    io::Read,
    sync::Mutex,
    time::{Duration, Instant},
};

const AGENT: &str = concat!(
    "DiscAtelier/",
    env!("CARGO_PKG_VERSION"),
    " (https://github.com/Reversed-Future/DiscAtelier)"
);
static NEXT: Mutex<Option<Instant>> = Mutex::new(None);
fn client(redirect: Policy) -> Result<Client, AppError> {
    Client::builder()
        .user_agent(AGENT)
        .redirect(redirect)
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(18))
        .build()
        .map_err(|_| error("无法连接资料服务。"))
}
fn bytes(response: Response, limit: u64) -> Result<Vec<u8>, AppError> {
    let mut data = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|_| error("资料读取失败。"))?;
    if data.len() as u64 > limit {
        return Err(error("资料超出大小限制。"));
    }
    Ok(data)
}
fn wait(lookup: &Lookup) -> Result<(), AppError> {
    loop {
        lookup.check()?;
        let mut next = NEXT
            .lock()
            .map_err(|_| error("MusicBrainz 查询队列不可用。"))?;
        let now = Instant::now();
        if next.is_none_or(|at| at <= now) {
            *next = Some(now + Duration::from_millis(1050));
            return Ok(());
        }
        drop(next);
        std::thread::sleep(Duration::from_millis(60));
    }
}
pub fn get<T: serde::de::DeserializeOwned>(
    base: &str,
    route: &str,
    params: &[(&str, String)],
    lookup: &Lookup,
) -> Result<T, AppError> {
    let url = endpoint(base, route)?;
    let agent = client(Policy::none())?;
    for attempt in 0..3 {
        wait(lookup)?;
        let response = agent
            .get(url.clone())
            .query(params)
            .send()
            .map_err(|_| error("MusicBrainz 连接失败或超时，请检查服务地址和网络。"))?;
        lookup.check()?;
        match response.status() {
            StatusCode::OK => {
                return serde_json::from_slice(&bytes(response, 4 * 1024 * 1024)?)
                    .map_err(|_| error("MusicBrainz 返回的发行资料格式无效。"))
            }
            StatusCode::SERVICE_UNAVAILABLE | StatusCode::TOO_MANY_REQUESTS if attempt < 2 => {
                for _ in 0..(20 * (attempt + 1)) {
                    lookup.check()?;
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
            StatusCode::NOT_FOUND => {
                return Err(error(
                    "MusicBrainz 未收录该发行或盘片，请尝试其他查询方式。",
                ))
            }
            status => {
                return Err(error(format!(
                    "MusicBrainz 查询失败（HTTP {}），请稍后重试。",
                    status.as_u16()
                )))
            }
        }
    }
    Err(error("MusicBrainz 服务繁忙，请稍后重试。"))
}
pub fn cover(id: &str, size: u16) -> Result<Option<String>, AppError> {
    let id = super::mapping::mbid(id)?;
    let policy = Policy::custom(|attempt| {
        let url = attempt.url();
        if attempt.previous().len() < 5
            && url.scheme() == "https"
            && url.port().is_none()
            && url.host_str().is_some_and(|host| {
                host == "coverartarchive.org"
                    || host == "archive.org"
                    || host.ends_with(".archive.org")
            })
        {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    let response = client(policy)?
        .get(format!(
            "https://coverartarchive.org/release/{id}/front-{size}"
        ))
        .send()
        .map_err(|_| error("封面下载失败。"))?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(error("封面服务暂时不可用。"));
    }
    let limit = if size == 250 {
        1024 * 1024
    } else {
        8 * 1024 * 1024
    };
    let data = bytes(response, limit)?;
    let mime = match image::guess_format(&data) {
        Ok(image::ImageFormat::Jpeg) => "image/jpeg",
        Ok(image::ImageFormat::Png) => "image/png",
        Ok(image::ImageFormat::WebP) => "image/webp",
        _ => return Err(error("不支持的封面格式。")),
    };
    Ok(Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(data)
    )))
}
