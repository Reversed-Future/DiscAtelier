//! Only public catalogue reads. Never send local paths, purchases or user credentials.
use crate::video_metadata::providers::http;
use discatelier_contracts::AppError;
use serde_json::{json, Value};

const WORKS: &str = "https://api.nextmoe.dev/v2/catalog/works";

fn error(message: &str) -> AppError {
    AppError::new("game_catalog", message)
}

async fn fetch(
    build: impl FnOnce(reqwest::blocking::Client) -> reqwest::blocking::RequestBuilder + Send + 'static,
) -> Result<Value, AppError> {
    tauri::async_runtime::spawn_blocking(move || http::json(build(http::client()?)))
        .await
        .map_err(|_| error("游戏资料查询未完成。"))?
}

#[tauri::command]
pub async fn game_search(query: String, page: u32, adult: bool) -> Result<Value, AppError> {
    if query.trim().is_empty() || query.len() > 800 || !(1..=500).contains(&page) {
        return Err(error("请填写游戏名称并检查页码。"));
    }
    fetch(move |client| {
        client.get(WORKS).query(&[
            ("q", query.trim()),
            ("nsfw", if adult { "true" } else { "false" }),
            ("include", "titles,companies"),
            ("limit", "30"),
            ("page", &page.to_string()),
        ])
    })
    .await
}

#[tauri::command]
pub async fn game_work(id: u64, adult: bool) -> Result<Value, AppError> {
    fetch(move |client| {
        client.get(format!("{WORKS}/{id}")).query(&[
            ("nsfw", if adult { "true" } else { "false" }),
            (
                "include",
                "titles,refs,companies,characters,credits,intros,screenshots,releases,covers,links,ratings",
            ),
        ])
    })
    .await
}

#[tauri::command]
pub async fn game_releases(id: u64, page: u32) -> Result<Value, AppError> {
    if !(1..=100).contains(&page) {
        return Err(error("发行页码无效。"));
    }
    let body = json!({
        "filters": ["and", ["vn", "=", ["id", "=", format!("v{id}")]], ["official", "=", true]],
        "fields": "id,title,alttitle,gtin,catalog,media.medium,media.qty,platforms,released,languages.lang,minage,producers.name,producers.publisher,vns.rtype,patch,images.url,images.type,images.sexual,images.violence",
        "results": 100, "page": page
    });
    fetch(move |client| {
        client
            .post("https://api.vndb.org/kana/release")
            .header("Content-Type", "application/json")
            .body(body.to_string())
    })
    .await
}

/// Fetch only the public per-work feed. Resource downloads stay on the provider's site.
#[tauri::command]
pub async fn game_resources(id: u64) -> Result<String, AppError> {
    use std::io::Read;
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("https://www.kungal.com/rss/galgame/{id}.xml");
        let response = http::send(http::client()?.get(url), &Default::default())?;
        if !response.status().is_success() {
            return Err(error("鲲资源列表暂不可用，可直接前往作品页。"));
        }
        let mut xml = String::new();
        const LIMIT: u64 = 2 * 1024 * 1024;
        response
            .take(LIMIT + 1)
            .read_to_string(&mut xml)
            .map_err(|_| error("无法读取资源列表。"))?;
        if xml.len() > LIMIT as usize || xml.contains("<!DOCTYPE") {
            return Err(error("资源列表格式无效。"));
        }
        Ok(xml)
    })
    .await
    .map_err(|_| error("资源查询未完成。"))?
}
