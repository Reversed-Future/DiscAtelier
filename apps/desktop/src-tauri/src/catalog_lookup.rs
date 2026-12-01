use discatelier_contracts::AppError;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

#[derive(Default)]
pub struct Lookups(Mutex<HashMap<String, Lookup>>);

#[derive(Clone, Default)]
pub struct Lookup(Arc<AtomicBool>);

fn stopped() -> AppError {
    AppError::new("lookup", "查找已停止。")
}

impl Lookup {
    pub fn check(&self) -> Result<(), AppError> {
        if self.0.load(Ordering::Acquire) {
            Err(stopped())
        } else {
            Ok(())
        }
    }
}
impl Lookups {
    pub fn token(&self, id: Option<String>) -> Result<Lookup, AppError> {
        match id {
            Some(id) => self
                .0
                .lock()
                .map_err(|_| stopped())?
                .get(&id)
                .cloned()
                .ok_or_else(stopped),
            None => Ok(Lookup::default()),
        }
    }
}
#[tauri::command]
pub fn catalog_lookup_begin(lookups: tauri::State<'_, Lookups>) -> Result<String, AppError> {
    let id = uuid::Uuid::new_v4().to_string();
    lookups
        .0
        .lock()
        .map_err(|_| stopped())?
        .insert(id.clone(), Lookup::default());
    Ok(id)
}
#[tauri::command]
pub fn catalog_lookup_end(lookups: tauri::State<'_, Lookups>, id: String) -> Result<(), AppError> {
    if let Some(token) = lookups.0.lock().map_err(|_| stopped())?.remove(&id) {
        token.0.store(true, Ordering::Release);
    }
    Ok(())
}
