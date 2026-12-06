//! The same SQLite settings profile as src/settings-store.cjs, at the same path, so the
//! Electron and Tauri builds share one set of preferences.

use rusqlite::{params, Connection};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::State;

pub struct Settings(Mutex<Option<Connection>>);

const FAILED: &str = "The Windows settings profile could not be read or written.";

impl Settings {
    pub fn new() -> Self {
        Settings(Mutex::new(None))
    }

    fn with<T>(&self, file: &Path, work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let mut slot = self.0.lock().unwrap();
        if slot.is_none() {
            let connection = Connection::open(file).map_err(|error| format!("{FAILED} {error}"))?;
            connection.busy_timeout(Duration::from_millis(2000)).map_err(|error| format!("{FAILED} {error}"))?;
            connection
                .execute("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)", [])
                .map_err(|error| format!("{FAILED} {error}"))?;
            *slot = Some(connection);
        }
        work(slot.as_mut().unwrap()).map_err(|error| format!("{FAILED} {error}"))
    }
}

fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some('a'..='z'))
        && name.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric())
        && !matches!(
            name,
            "constructor" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" | "toLocaleString" | "toString" | "valueOf"
        )
}

fn write(connection: &mut Connection, values: &Map<String, Value>, replace: bool) -> Result<(), String> {
    if values.len() > 256 || serde_json::to_string(values).map(|text| text.len()).unwrap_or(usize::MAX) > 128 * 1024 {
        return Err("Invalid settings size.".into());
    }
    if let Some(name) = values.keys().find(|name| !valid_name(name)) {
        return Err(format!("Invalid setting name: {name}"));
    }
    let sql = if replace {
        "INSERT INTO settings VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET value = excluded.value"
    } else {
        "INSERT OR IGNORE INTO settings VALUES (?1, ?2)"
    };
    let run = |connection: &mut Connection| -> rusqlite::Result<()> {
        let transaction = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        {
            let mut statement = transaction.prepare(sql)?;
            for (name, value) in values {
                statement.execute(params![name, value.to_string()])?;
            }
        }
        transaction.commit()
    };
    run(connection).map_err(|error| format!("{FAILED} {error}"))
}

pub fn file(user_data: &Path) -> std::path::PathBuf {
    user_data.join("settings.sqlite")
}

#[tauri::command]
pub fn settings_load(settings: State<Settings>, studio: State<crate::Studio>, legacy: Value) -> Result<Map<String, Value>, String> {
    let legacy = legacy.as_object().cloned().unwrap_or_default();
    let path = file(&studio.user_data);
    settings.with(&path, |_| Ok(()))?;
    let mut slot = settings.0.lock().unwrap();
    let connection = slot.as_mut().unwrap();
    write(connection, &legacy, false)?;
    let mut statement = connection.prepare("SELECT name, value FROM settings").map_err(|error| format!("{FAILED} {error}"))?;
    let rows = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|error| format!("{FAILED} {error}"))?;
    let mut values = Map::new();
    for row in rows {
        let (name, value) = row.map_err(|error| format!("{FAILED} {error}"))?;
        values.insert(name, serde_json::from_str(&value).unwrap_or(Value::Null));
    }
    Ok(values)
}

#[tauri::command]
pub fn settings_write(settings: State<Settings>, studio: State<crate::Studio>, values: Value) -> Result<(), String> {
    let values = values.as_object().cloned().ok_or("Invalid settings.")?;
    let path = file(&studio.user_data);
    settings.with(&path, |_| Ok(()))?;
    let mut slot = settings.0.lock().unwrap();
    write(slot.as_mut().unwrap(), &values, true)
}
