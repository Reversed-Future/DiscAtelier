use super::{
    http,
    mapping::{mbid, Release, Response},
    service_base, validate_id,
};
use crate::{
    catalog_import::{Imports, PreparedImport, MAX_AGE},
    catalog_lookup::{Lookup, Lookups},
    commands::{self, LibraryState},
    data_location::DataLocation,
};
use discatelier_contracts::*;
use discatelier_integration_http::error;
use std::{sync::Mutex, time::Instant};
use tauri::State;

const PAGE: u32 = 15;
#[derive(Default)]
pub struct Catalog(Mutex<Option<(MetadataRelease<String>, String, Instant)>>);

fn search_query(mode: &str, text: &str) -> Result<String, AppError> {
    let quote = |s: &str| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""));
    match mode {
        "barcode" if text.bytes().all(|c| c.is_ascii_digit()) => {
            Ok(format!("barcode:{}", quote(text)))
        }
        "barcode" => Err(error("条码只能包含数字。")),
        "catalog" => Ok(format!("catno:{}", quote(text))),
        "keyword" => Ok(text
            .split_whitespace()
            .map(quote)
            .collect::<Vec<_>>()
            .join(" AND ")),
        _ => Err(error("请选择有效的查询方式。")),
    }
}
fn search(
    base: &str,
    request: MetadataSearch,
    lookup: &Lookup,
) -> Result<MetadataResults<String>, AppError> {
    let text = request.query.trim();
    if text.is_empty() || text.len() > 1000 || !(1..=100).contains(&request.page) {
        return Err(error("请输入有效的查询内容和页码。"));
    }
    let offset = (request.page - 1) * PAGE;
    let response: Response = if request.mode == "disc" {
        validate_id(text)?;
        http::get(
            base,
            &format!("discid/{text}"),
            &[("fmt", "json".into()), ("inc", "artists+labels".into())],
            lookup,
        )?
    } else {
        let query = search_query(&request.mode, text)?;
        http::get(
            base,
            "release/",
            &[
                ("query", query),
                ("fmt", "json".into()),
                ("limit", PAGE.to_string()),
                ("offset", offset.to_string()),
            ],
            lookup,
        )?
    };
    let items = response.count.unwrap_or(response.releases.len() as u64);
    let skip = if request.mode == "disc" {
        offset as usize
    } else {
        0
    };
    let results = response
        .releases
        .into_iter()
        .skip(skip)
        .take(PAGE as usize)
        .map(Release::summary)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(MetadataResults {
        results,
        pagination: Pagination {
            items,
            page: request.page,
            pages: items.div_ceil(PAGE as u64).min(100) as u32,
        },
    })
}

#[tauri::command]
pub async fn musicbrainz_search(
    directory: State<'_, DataLocation>,
    request: MetadataSearch,
    lookups: State<'_, Lookups>,
    lookup_id: Option<String>,
) -> Result<MetadataResults<String>, AppError> {
    let lookup = lookups.token(lookup_id)?;
    let base = service_base(&directory)?;
    tauri::async_runtime::spawn_blocking(move || search(&base, request, &lookup))
        .await
        .map_err(|_| error("MusicBrainz 查询未完成。"))?
}
#[tauri::command]
pub async fn musicbrainz_release(
    directory: State<'_, DataLocation>,
    catalog: State<'_, Catalog>,
    id: String,
    lookups: State<'_, Lookups>,
    lookup_id: Option<String>,
) -> Result<MetadataRelease<String>, AppError> {
    let lookup = lookups.token(lookup_id)?;
    let base = service_base(&directory)?;
    let id = mbid(&id)?;
    let token = lookup.clone();
    let release = tauri::async_runtime::spawn_blocking(move || {
        let raw: Release = http::get(
            &base,
            &format!("release/{id}"),
            &[
                (
                    "inc",
                    "artists+recordings+labels+genres+release-groups".into(),
                ),
                ("fmt", "json".into()),
            ],
            &token,
        )?;
        if raw.id != id {
            return Err(error("返回的发行与所选版本不一致。"));
        }
        raw.details()
    })
    .await
    .map_err(|_| error("发行资料读取未完成。"))??;
    let mut slot = catalog.0.lock().map_err(|_| error("发行缓存不可用。"))?;
    lookup.check()?;
    *slot = Some((
        release.clone(),
        chrono::Utc::now().to_rfc3339(),
        Instant::now(),
    ));
    Ok(release)
}
#[tauri::command]
pub async fn musicbrainz_cover(id: String, size: Option<u16>) -> Result<Option<String>, AppError> {
    static THUMBS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let size = size.unwrap_or(1200);
    let _permit = match size {
        250 => Some(
            THUMBS
                .acquire()
                .await
                .map_err(|_| error("封面请求已取消。"))?,
        ),
        500 | 1200 => None,
        _ => return Err(error("不支持的封面大小。")),
    };
    tauri::async_runtime::spawn_blocking(move || http::cover(&id, size))
        .await
        .map_err(|_| error("封面读取未完成。"))?
}
#[tauri::command]
pub async fn musicbrainz_prepare_import(
    catalog: State<'_, Catalog>,
    imports: State<'_, Imports>,
    library: State<'_, LibraryState>,
    id: String,
    refresh_cover: bool,
) -> Result<ImportPreview, AppError> {
    let (release, fetched_at, created) = catalog
        .0
        .lock()
        .map_err(|_| error("发行缓存不可用。"))?
        .as_ref()
        .filter(|(r, _, at)| r.id == id && at.elapsed() < MAX_AGE)
        .cloned()
        .ok_or_else(|| error("资料已过期，请重新查询这个发行。"))?;
    let (mut edition, identifiers) =
        discatelier_provider_discogs::import_draft(&release, "music".into())?;
    if edition.catalog_number.is_empty() {
        if let Some(label) = release.labels.iter().find(|l| !l.catno.is_empty()) {
            edition.catalog_number = label.catno.clone();
        }
    }
    let source = EditionSource {
        provider_id: "musicbrainz".into(),
        external_id: id.clone(),
        fetched_at,
    };
    validate_source(&source, &identifiers)?;
    let token = imports.insert(PreparedImport {
        content: EditionContent::from(&release),
        source: source.clone(),
        identifiers,
        created,
    })?;
    let external = id.clone();
    let existing = commands::run(library.inner().clone(), move |service| {
        service.source_copy("musicbrainz", &external)
    })
    .await?;
    let (cover, cover_error) =
        if !release.images.is_empty() && (existing.is_none() || refresh_cover) {
            match musicbrainz_cover(id, None).await {
                Ok(data) => (data, None),
                Err(_) => (None, Some("封面未能保存，可重试或选择本地图片。".into())),
            }
        } else {
            (None, None)
        };
    Ok(ImportPreview {
        token,
        edition,
        source,
        existing,
        cover,
        cover_error,
    })
}
#[tauri::command]
pub fn musicbrainz_open_release(app: tauri::AppHandle, id: String) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let id = mbid(&id)?;
    app.opener()
        .open_url(
            format!("https://musicbrainz.org/release/{id}"),
            None::<&str>,
        )
        .map_err(|_| error("无法打开系统浏览器。"))
}
