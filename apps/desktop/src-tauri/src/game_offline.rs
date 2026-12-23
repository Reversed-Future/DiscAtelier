//! Read-only MADB data, independent of the collection and network providers.
use discatelier_contracts::AppError;
use rusqlite::{params, Connection, MAIN_DB};
use serde::Serialize;
use std::{
    io::Cursor,
    sync::{LazyLock, Mutex},
};
use zip::ZipArchive;

const PAGE_SIZE: u32 = 30;
const SNAPSHOT: &[u8] = include_bytes!("../catalog/madb.zip");
static CATALOG: LazyLock<Result<Mutex<Catalog>, String>> =
    LazyLock::new(|| Catalog::load().map(Mutex::new).map_err(|e| e.to_string()));

struct Catalog {
    db: Connection,
    platforms: Vec<String>,
    version: String,
    notice: String,
}

#[derive(Serialize)]
pub struct Results {
    items: Vec<Package>,
    platforms: Vec<String>,
    version: String,
    notice: String,
    more: bool,
}

#[derive(Serialize)]
struct Package {
    id: String,
    title: String,
    platform: String,
    version: String,
    released: String,
    publisher: String,
    language: String,
    rating: String,
    barcodes: Vec<String>,
    products: Vec<String>,
    carrier: String,
    label: String,
    quantity: u32,
}

impl Catalog {
    fn load() -> Result<Self, Box<dyn std::error::Error>> {
        let mut archive = ZipArchive::new(Cursor::new(SNAPSHOT))?;
        let file = archive.by_name("madb.sqlite3")?;
        let size = usize::try_from(file.size())?;
        let mut db = Connection::open_in_memory()?;
        db.deserialize_read_exact(MAIN_DB, file, size, true)?;
        let (version, notice) = db.query_row("SELECT version, notice FROM source", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
        let platforms = db
            .prepare("SELECT name FROM platforms GROUP BY name ORDER BY count(*) DESC, name")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Self {
            db,
            platforms,
            version,
            notice,
        })
    }

    fn search(&self, term: &str, platform: &str, page: u32) -> rusqlite::Result<Results> {
        // Only the separate search terms are folded. Never conflate editions with shared codes.
        let mut statement = self.db.prepare_cached(
            "SELECT id,title,platform,version,released,publisher,language,rating,barcode,
                    catalog,carrier,label,quantity FROM packages
             WHERE (?1 = '' OR instr(terms, ?1) > 0)
               AND (?2 = '' OR rowid IN (SELECT package FROM platforms WHERE name = ?2))
             ORDER BY CASE WHEN ?1 = '' THEN 0
                        WHEN instr(char(10)||terms||char(10), char(10)||?1||char(10)) > 0 THEN 0
                        WHEN instr(terms, ?1) = 1 THEN 1 ELSE 2 END,
                      released DESC, id
             LIMIT ?3 OFFSET ?4",
        )?;
        let offset = i64::from(page - 1) * i64::from(PAGE_SIZE);
        let mut items = statement
            .query_map(params![term, platform, PAGE_SIZE + 1, offset], |r| {
                Ok(Package {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    platform: r.get(2)?,
                    version: r.get(3)?,
                    released: r.get(4)?,
                    publisher: r.get(5)?,
                    language: r.get(6)?,
                    rating: r.get(7)?,
                    barcodes: r.get::<_, String>(8)?.lines().map(String::from).collect(),
                    products: r.get::<_, String>(9)?.lines().map(String::from).collect(),
                    carrier: r.get(10)?,
                    label: r.get(11)?,
                    quantity: r.get(12)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let more = items.len() > PAGE_SIZE as usize;
        items.truncate(PAGE_SIZE as usize);
        Ok(Results {
            items,
            more,
            platforms: self.platforms.clone(),
            version: self.version.clone(),
            notice: self.notice.clone(),
        })
    }
}

fn failure(reason: impl std::fmt::Display) -> AppError {
    AppError::diagnostic("game_physical_search", reason.to_string());
    AppError::new(
        "game_physical_search",
        "无法读取内置实体游戏库，请检查安装文件。",
    )
}

#[tauri::command]
pub async fn game_physical_search(
    query: String,
    platform: String,
    page: u32,
) -> Result<Results, AppError> {
    if page == 0 || query.len() > 4096 || platform.len() > 800 || query.contains(['\n', '\r', '\0'])
    {
        return Err(AppError::new(
            "game_physical_search",
            "请检查游戏关键词和页码。",
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let index = CATALOG.as_ref().map_err(failure)?.lock().map_err(failure)?;
        index.search(&query, &platform, page).map_err(failure)
    })
    .await
    .map_err(failure)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_editions() {
        let db = Catalog::load().unwrap();
        for (term, platform, id) in [
            ("4948872342018", "PS4", "M720626"),
            ("slps25030", "PS2", "M723459"),
            ("4582224494392", "PS3", "M763280"),
            ("4549576003191", "Xbox 360", "M738934"),
            ("ぷよぷよテトリス", "Wii U", "M755439"),
            ("lahaxv7ajpn", "Nintendo Switch", "M1077389"),
        ] {
            let rows = db.search(term, platform, 1).unwrap().items;
            assert!(rows.iter().any(|r| r.id == id), "{platform}");
        }
        assert!(db
            .search("4948872342018", "PS2", 1)
            .unwrap()
            .items
            .is_empty());
        let first = db.search("", "PS2", 1).unwrap();
        assert!(first.more);
        let second = db.search("", "PS2", 2).unwrap();
        assert!(first
            .items
            .iter()
            .all(|a| second.items.iter().all(|b| a.id != b.id)));
        assert!(db
            .db
            .execute("DELETE FROM packages WHERE id='M720626'", [])
            .is_err());
    }
}
