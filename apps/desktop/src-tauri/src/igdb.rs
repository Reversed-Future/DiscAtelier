//! IGDB requests run in the native host. Personal Twitch credentials never leave
//! the Windows credential store except for obtaining an app token from Twitch.
use crate::video_metadata::providers::http;
use discatelier_contracts::AppError;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    sync::Mutex,
    time::{Duration, Instant},
};

const TOKEN: &str = "https://id.twitch.tv/oauth2/token";
const GAMES: &str = "https://api.igdb.com/v4/games";
const FIELDS: &str = "name,cover.image_id,summary,first_release_date,platforms.name,alternative_names.name,involved_companies.company.name,involved_companies.developer,involved_companies.publisher";

fn error(message: &str) -> AppError {
    AppError::new("igdb", message)
}
fn vault_error() -> AppError {
    error("无法访问 IGDB 的 Windows 凭据。")
}
fn entry() -> Result<keyring::Entry, AppError> {
    let service = "com.reversedfuture.discatelier";
    #[cfg(any(debug_assertions, feature = "performance-harness"))]
    let service = if std::env::var_os("DISCATELIER_TEST_DATA_DIR").is_some() {
        "com.reversedfuture.discatelier.integration-test"
    } else {
        service
    };
    keyring::Entry::new(service, "igdb-twitch").map_err(|_| vault_error())
}

#[derive(Deserialize, Serialize)]
struct Credentials {
    id: String,
    secret: String,
}
fn read() -> Result<Option<Credentials>, AppError> {
    match entry()?.get_password() {
        Ok(value) => serde_json::from_str(&value)
            .map(Some)
            .map_err(|_| vault_error()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(vault_error()),
    }
}

#[derive(Deserialize)]
struct Grant {
    access_token: String,
    expires_in: u64,
}
struct Token {
    id: String,
    grant: Grant,
    obtained: Instant,
}

fn authenticate(keys: &Credentials) -> Result<Token, AppError> {
    if [&keys.id, &keys.secret]
        .iter()
        .any(|s| s.is_empty() || s.len() > 256 || !s.bytes().all(|c| c.is_ascii_graphic()))
    {
        return Err(error("请检查 Twitch Client ID 和 Client Secret。"));
    }
    let request = http::client()?.post(TOKEN).form(&[
        ("client_id", keys.id.as_str()),
        ("client_secret", keys.secret.as_str()),
        ("grant_type", "client_credentials"),
    ]);
    let response = http::send(request, &Default::default())?;
    if !response.status().is_success() {
        return Err(error(match response.status().as_u16() {
            400 | 401 | 403 => "Twitch 验证失败，请检查 Client ID 和 Client Secret。",
            429 => "Twitch 请求过于频繁，请稍后重试。",
            _ => "暂时无法验证 Twitch 凭据，请稍后重试。",
        }));
    }
    let grant: Grant = serde_json::from_reader(response.take(16384))
        .map_err(|_| error("Twitch 授权响应无效。"))?;
    if grant.access_token.is_empty() || grant.expires_in == 0 {
        return Err(error("未获得 Twitch 访问令牌。"));
    }
    Ok(Token {
        id: keys.id.clone(),
        grant,
        obtained: Instant::now(),
    })
}

#[derive(Default)]
struct Session {
    token: Option<Token>,
    last: Option<Instant>,
}
static SESSION: Mutex<Session> = Mutex::new(Session {
    token: None,
    last: None,
});

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| error("IGDB 操作未完成。"))?
}

#[tauri::command]
pub async fn igdb_configured() -> Result<bool, AppError> {
    blocking(|| Ok(read()?.is_some())).await
}

#[tauri::command]
pub async fn igdb_configure(
    client_id: String,
    client_secret: String,
    forget: bool,
) -> Result<(), AppError> {
    blocking(move || {
        let mut state = SESSION.lock().map_err(|_| vault_error())?;
        if forget {
            match entry()?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => state.token = None,
                Err(_) => return Err(vault_error()),
            }
        } else {
            let keys = Credentials {
                id: client_id,
                secret: client_secret,
            };
            let token = authenticate(&keys)?;
            let value = serde_json::to_string(&keys).map_err(|_| vault_error())?;
            entry()?.set_password(&value).map_err(|_| vault_error())?;
            state.token = Some(token);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn igdb_instructions(app: tauri::AppHandle) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url("https://api-docs.igdb.com/", None::<&str>)
        .map_err(|_| error("无法打开 IGDB 接入说明。"))
}

fn query_text(text: &str, page: u32) -> Result<String, AppError> {
    let term = text.trim();
    if term.is_empty()
        || term.chars().count() > 200
        || term.contains(['"', '\\'])
        || term.chars().any(char::is_control)
        || !(1..=500).contains(&page)
    {
        return Err(error("请输入游戏名，去掉英文双引号、反斜杠和换行。"));
    }
    Ok(format!(
        "search \"{term}\"; fields {FIELDS}; limit 20; offset {};",
        (page - 1) * 20
    ))
}

#[derive(Deserialize, Serialize)]
struct Named {
    name: String,
}
#[derive(Deserialize, Serialize)]
struct Cover {
    image_id: String,
}
#[derive(Deserialize, Serialize)]
struct Credit {
    company: Option<Named>,
    #[serde(default)]
    developer: bool,
    #[serde(default)]
    publisher: bool,
}
#[derive(Deserialize, Serialize)]
pub struct Game {
    id: u64,
    name: String,
    summary: Option<String>,
    first_release_date: Option<i64>,
    cover: Option<Cover>,
    #[serde(default)]
    platforms: Vec<Named>,
    #[serde(default)]
    alternative_names: Vec<Named>,
    #[serde(default)]
    involved_companies: Vec<Credit>,
}

impl Session {
    fn search(&mut self, body: String) -> Result<Vec<Game>, AppError> {
        let keys = read()?.ok_or_else(|| error("请先在设置的「游戏资料」中配置 IGDB。"))?;
        let client = http::client()?;
        for attempt in 0..2 {
            if self.token.as_ref().is_none_or(|t| {
                t.id != keys.id || t.obtained.elapsed().as_secs() + 60 >= t.grant.expires_in
            }) {
                self.token = Some(authenticate(&keys)?);
            }
            if let Some(last) = self.last {
                std::thread::sleep(Duration::from_millis(260).saturating_sub(last.elapsed()));
            }
            let token = self.token.as_ref().ok_or_else(vault_error)?;
            let request = client
                .post(GAMES)
                .header("Client-ID", &keys.id)
                .bearer_auth(&token.grant.access_token)
                .header("Accept", "application/json")
                .body(body.clone());
            self.last = Some(Instant::now());
            let response = http::send(request, &Default::default())?;
            match response.status().as_u16() {
                200 => {
                    return serde_json::from_reader(response.take(4 * 1024 * 1024))
                        .map_err(|_| error("无法读取 IGDB 作品资料。"))
                }
                401 if attempt == 0 => self.token = None,
                401 | 403 => return Err(error("IGDB 拒绝访问，请重新验证 Twitch 凭据。")),
                429 => return Err(error("IGDB 请求过于频繁，请稍后重试。")),
                _ => return Err(error("IGDB 作品查询失败，请稍后重试。")),
            }
        }
        Err(error("IGDB 授权失败。"))
    }
}

#[tauri::command]
pub async fn igdb_search(query: String, page: u32) -> Result<Vec<Game>, AppError> {
    let body = query_text(&query, page)?;
    blocking(move || SESSION.lock().map_err(|_| vault_error())?.search(body)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn search_contract() {
        let body = query_text(" Destiny ", 2).unwrap();
        assert!(body.starts_with("search \"Destiny\";"));
        assert!(body.ends_with("limit 20; offset 20;"));
        assert!(query_text("x\"; fields *;", 1).is_err());
        assert!(query_text("a", 0).is_err());
        let result:Vec<Game>=serde_json::from_str(r#"[{"id":1,"name":"A"},{"id":2,"name":"B","cover":{"image_id":"test"},"involved_companies":[{"company":{"name":"B"},"developer":true}]}]"#).unwrap();
        assert!(result[0].cover.is_none());
        assert!(result[1].involved_companies[0].developer);
    }
}
