use crate::{
    commands::{self, LibraryState},
    data_location::DataLocation,
    integration_settings,
};
use discatelier_contracts::{AppError, MusicSupplement, SupplementTrack};
use discatelier_integration_http::error;
use discatelier_provider_netease::{self as provider, AlbumResult, AlbumSearchPage};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const ALBUM_CACHE_TTL: Duration = Duration::from_secs(600);

#[derive(Default)]
pub struct NeteaseState(pub Mutex<HashMap<u64, (Instant, MusicSupplement)>>);
pub fn cached_album(state: &NeteaseState, id: u64) -> Result<MusicSupplement, AppError> {
    state
        .0
        .lock()
        .map_err(|_| error("资料缓存不可用。"))?
        .get(&id)
        .filter(|(time, _)| time.elapsed() < ALBUM_CACHE_TTL)
        .map(|(_, album)| album.clone())
        .ok_or_else(|| error("网易云预览已过期，请重新读取。"))
}
pub fn cached_album_tracks(
    state: &NeteaseState,
    selected: &HashSet<u64>,
) -> Result<HashMap<u64, SupplementTrack>, AppError> {
    let mut tracks = HashMap::new();
    if !selected.is_empty() {
        let cache = state.0.lock().map_err(|_| error("资料缓存不可用。"))?;
        for (_, album) in cache
            .values()
            .filter(|(time, _)| time.elapsed() < ALBUM_CACHE_TTL)
        {
            for song in album
                .tracks
                .iter()
                .filter(|song| selected.contains(&song.id))
            {
                tracks.insert(song.id, song.clone());
            }
        }
    }
    Ok(tracks)
}
fn cache_album(state: &NeteaseState, album: &MusicSupplement) -> Result<(), AppError> {
    let mut cache = state.0.lock().map_err(|_| error("资料缓存不可用。"))?;
    cache.retain(|_, (time, _)| time.elapsed() < ALBUM_CACHE_TTL);
    if cache.len() >= 20 {
        cache.clear();
    }
    cache.insert(album.album_id, (Instant::now(), album.clone()));
    Ok(())
}
pub fn search(
    runtime: &discatelier_netease_runtime::Runtime,
    settings: &integration_settings::Settings,
    query: &str,
) -> Result<Vec<AlbumResult>, AppError> {
    Ok(search_page(runtime, settings, query, 0)?.items)
}
pub fn search_page(
    runtime: &discatelier_netease_runtime::Runtime,
    settings: &integration_settings::Settings,
    query: &str,
    offset: u32,
) -> Result<AlbumSearchPage, AppError> {
    if settings.netease_mode == integration_settings::NeteaseMode::Builtin {
        provider::parse_search_page(
            runtime.request("search", serde_json::json!({"query":query,"offset":offset}))?,
            offset,
        )
    } else {
        provider::search_page(&settings.netease_base_url, query, offset)
    }
}
pub fn album(
    runtime: &discatelier_netease_runtime::Runtime,
    settings: &integration_settings::Settings,
    id: u64,
) -> Result<MusicSupplement, AppError> {
    if settings.netease_mode == integration_settings::NeteaseMode::Builtin {
        provider::parse_album(runtime.request("album", serde_json::json!({"id":id}))?, id)
    } else {
        provider::album(&settings.netease_base_url, id)
    }
}
#[tauri::command]
pub async fn netease_search(
    directory: tauri::State<'_, DataLocation>,
    runtime: tauri::State<'_, Arc<discatelier_netease_runtime::Runtime>>,
    query: String,
    offset: Option<u32>,
    lookups: tauri::State<'_, crate::catalog_lookup::Lookups>,
    lookup_id: Option<String>,
) -> Result<AlbumSearchPage, AppError> {
    let lookup = lookups.token(lookup_id)?;
    let settings = integration_settings::read(&directory.0)?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lookup.check()?;
        search_page(&runtime, &settings, &query, offset.unwrap_or(0))
    })
    .await
    .map_err(|_| error("网易云搜索未完成。"))?
}
#[tauri::command]
pub async fn netease_album(
    directory: tauri::State<'_, DataLocation>,
    runtime: tauri::State<'_, Arc<discatelier_netease_runtime::Runtime>>,
    state: tauri::State<'_, Arc<NeteaseState>>,
    id: u64,
    lookups: tauri::State<'_, crate::catalog_lookup::Lookups>,
    lookup_id: Option<String>,
) -> Result<MusicSupplement, AppError> {
    let lookup = lookups.token(lookup_id)?;
    let settings = integration_settings::read(&directory.0)?;
    let runtime = runtime.inner().clone();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lookup.check()?;
        let album = album(&runtime, &settings, id)?;
        lookup.check()?;
        cache_album(&state, &album)?;
        Ok(album)
    })
    .await
    .map_err(|_| error("网易云读取未完成。"))?
}
#[tauri::command]
pub async fn netease_song_album(
    directory: tauri::State<'_, DataLocation>,
    runtime: tauri::State<'_, Arc<discatelier_netease_runtime::Runtime>>,
    state: tauri::State<'_, Arc<NeteaseState>>,
    id: u64,
    lookups: tauri::State<'_, crate::catalog_lookup::Lookups>,
    lookup_id: Option<String>,
) -> Result<MusicSupplement, AppError> {
    let lookup = lookups.token(lookup_id)?;
    if id == 0 || id > 9_007_199_254_740_991 {
        return Err(error("歌曲 ID 无效。"));
    }
    let settings = integration_settings::read(&directory.0)?;
    let runtime = runtime.inner().clone();
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        lookup.check()?;
        let album_id = if settings.netease_mode == integration_settings::NeteaseMode::Builtin {
            provider::parse_song_album(
                runtime.request("songDetail", serde_json::json!({"id":id}))?,
                id,
            )?
        } else {
            provider::song_album(&settings.netease_base_url, id)?
        };
        lookup.check()?;
        let value = album(&runtime, &settings, album_id)?;
        if !value.tracks.iter().any(|track| track.id == id) {
            return Err(error("返回的专辑不包含链接中的歌曲。"));
        }
        lookup.check()?;
        cache_album(&state, &value)?;
        Ok(value)
    })
    .await
    .map_err(|_| error("网易云歌曲资料读取未完成。"))?
}
#[tauri::command]
pub async fn netease_saved(
    library: tauri::State<'_, LibraryState>,
    edition_id: String,
) -> Result<Option<MusicSupplement>, AppError> {
    commands::run(library.inner().clone(), move |s| s.supplement(&edition_id)).await
}
#[tauri::command]
pub async fn netease_apply(
    library: tauri::State<'_, LibraryState>,
    state: tauri::State<'_, Arc<NeteaseState>>,
    edition_id: String,
    revision: i64,
    id: u64,
) -> Result<(), AppError> {
    let album = cached_album(&state, id)?;
    commands::run(library.inner().clone(), move |s| {
        s.save_supplement(&edition_id, revision, &album)
    })
    .await
}
