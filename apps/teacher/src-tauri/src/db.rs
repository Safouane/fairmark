//! SQLite access for the webview. One connection behind a mutex: every batch runs in a single
//! IMMEDIATE transaction, so a domain change and its activity-log entries commit together.
//! The TypeScript side (`@fairmark/db`) owns the schema, migrations and the hash chain;
//! this module only executes SQL. Its contract mirrors `NodeSqliteDriver` used by the tests.

use rusqlite::{
    params_from_iter,
    types::{Value as SqlValue, ValueRef},
    Connection, TransactionBehavior,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, State};

pub const CONNECTION_PRAGMAS: &str = "PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;";

pub struct Database {
    conn: Arc<Mutex<Connection>>,
    data_dir: PathBuf,
    db_path: PathBuf,
}

impl Database {
    pub fn open(data_dir: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        let db_path = data_dir.join("fairmark.db");
        let conn = Connection::open(&db_path)?;
        conn.execute_batch(CONNECTION_PRAGMAS)?;
        Ok(Self { conn: Arc::new(Mutex::new(conn)), data_dir, db_path })
    }
}

#[derive(Deserialize)]
pub struct Stmt {
    sql: String,
    /// `None` runs the SQL as a multi-statement script (migrations).
    params: Option<Vec<Value>>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BatchResult {
    changes: usize,
    last_insert_rowid: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    data_dir: String,
    db_path: String,
    version: String,
}

fn to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => SqlValue::Text(s.clone()),
        // Arrays and objects are stored as JSON text.
        other => SqlValue::Text(other.to_string()),
    }
}

fn from_sql(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Value::from(f),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Array(b.iter().map(|x| Value::from(*x)).collect()),
    }
}

pub fn select(conn: &Connection, sql: &str, params: &[Value]) -> rusqlite::Result<Vec<Map<String, Value>>> {
    let mut stmt = conn.prepare_cached(sql)?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(params_from_iter(params.iter().map(to_sql)))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut map = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            map.insert(name.clone(), from_sql(row.get_ref(i)?));
        }
        out.push(map);
    }
    Ok(out)
}

pub fn batch(conn: &mut Connection, stmts: &[Stmt]) -> rusqlite::Result<Vec<BatchResult>> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut results = Vec::with_capacity(stmts.len());
    for s in stmts {
        match &s.params {
            None => {
                tx.execute_batch(&s.sql)?;
                results.push(BatchResult { changes: 0, last_insert_rowid: 0 });
            }
            Some(params) => {
                // cached: large imports repeat the same INSERT thousands of times
                let changes = tx.prepare_cached(&s.sql)?.execute(params_from_iter(params.iter().map(to_sql)))?;
                results.push(BatchResult { changes, last_insert_rowid: tx.last_insert_rowid() });
            }
        }
    }
    tx.commit()?; // dropping `tx` without commit rolls back
    Ok(results)
}

/// `VACUUM INTO` a timestamped copy and keep only the newest `keep` backups.
pub fn backup(conn: &Connection, data_dir: &std::path::Path, label: &str, keep: usize) -> Result<PathBuf, String> {
    let safe: String = label
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let dir = data_dir.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis();
    let path = dir.join(format!("fairmark-{ms:013}-{safe}.db"));
    conn.execute("VACUUM INTO ?1", [path.to_string_lossy().as_ref()]).map_err(|e| e.to_string())?;

    let mut existing: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("fairmark-") && n.ends_with(".db"))
        })
        .collect();
    existing.sort(); // names start with a zero-padded timestamp
    let excess = existing.len().saturating_sub(keep.max(1));
    for old in existing.into_iter().take(excess) {
        let _ = std::fs::remove_file(old);
    }
    Ok(path)
}

#[tauri::command]
pub async fn db_select(db: State<'_, Database>, sql: String, params: Option<Vec<Value>>) -> Result<Vec<Map<String, Value>>, String> {
    let conn = db.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "database lock poisoned".to_string())?;
        select(&guard, &sql, params.as_deref().unwrap_or(&[])).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn db_batch(db: State<'_, Database>, stmts: Vec<Stmt>) -> Result<Vec<BatchResult>, String> {
    let conn = db.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = conn.lock().map_err(|_| "database lock poisoned".to_string())?;
        batch(&mut guard, &stmts).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn db_backup(db: State<'_, Database>, label: String, keep: Option<usize>) -> Result<String, String> {
    let conn = db.conn.clone();
    let data_dir = db.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "database lock poisoned".to_string())?;
        backup(&guard, &data_dir, &label, keep.unwrap_or(14)).map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn app_info(app: AppHandle, db: State<'_, Database>) -> AppInfo {
    AppInfo {
        data_dir: db.data_dir.to_string_lossy().into_owned(),
        db_path: db.db_path.to_string_lossy().into_owned(),
        version: app.package_info().version.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(CONNECTION_PRAGMAS).unwrap();
        c
    }

    fn stmt(sql: &str, params: Option<Vec<Value>>) -> Stmt {
        Stmt { sql: sql.into(), params }
    }

    #[test]
    fn bundled_sqlite_has_fts5_strict_and_json() {
        let mut c = mem();
        batch(
            &mut c,
            &[
                stmt("CREATE TABLE t (x INTEGER, j TEXT CHECK (json_valid(j))) STRICT; CREATE VIRTUAL TABLE f USING fts5(a, tokenize = 'unicode61 remove_diacritics 2');", None),
                stmt("INSERT INTO f (a) VALUES (?)", Some(vec![json!("Équation du second degré")])),
            ],
        )
        .unwrap();
        let rows = select(&c, "SELECT a FROM f WHERE f MATCH 'equation'", &[]).unwrap();
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn batch_rolls_back_entirely_on_error() {
        let mut c = mem();
        batch(&mut c, &[stmt("CREATE TABLE t (x INTEGER NOT NULL) STRICT;", None)]).unwrap();
        let err = batch(
            &mut c,
            &[stmt("INSERT INTO t (x) VALUES (?)", Some(vec![json!(1)])), stmt("INSERT INTO t (x) VALUES (?)", Some(vec![Value::Null]))],
        );
        assert!(err.is_err());
        let rows = select(&c, "SELECT COUNT(*) AS n FROM t", &[]).unwrap();
        assert_eq!(rows[0]["n"], json!(0));
    }

    #[test]
    fn values_round_trip() {
        let mut c = mem();
        batch(&mut c, &[stmt("CREATE TABLE v (i INTEGER, r REAL, s TEXT, n TEXT, b INTEGER) STRICT;", None)]).unwrap();
        let res = batch(
            &mut c,
            &[stmt("INSERT INTO v VALUES (?, ?, ?, ?, ?)", Some(vec![json!(42), json!(1.5), json!("règle"), Value::Null, json!(true)]))],
        )
        .unwrap();
        assert_eq!(res[0], BatchResult { changes: 1, last_insert_rowid: 1 });
        let rows = select(&c, "SELECT * FROM v", &[]).unwrap();
        assert_eq!(rows[0]["i"], json!(42));
        assert_eq!(rows[0]["r"], json!(1.5));
        assert_eq!(rows[0]["s"], json!("règle"));
        assert_eq!(rows[0]["n"], Value::Null);
        assert_eq!(rows[0]["b"], json!(1));
    }

    #[test]
    fn backup_writes_a_copy_and_rotates() {
        let dir = std::env::temp_dir().join(format!("fairmark-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut c = Connection::open(dir.join("fairmark.db")).unwrap();
        c.execute_batch(CONNECTION_PRAGMAS).unwrap();
        batch(&mut c, &[stmt("CREATE TABLE t (x INTEGER) STRICT; INSERT INTO t VALUES (7);", None)]).unwrap();
        for i in 0..4 {
            backup(&c, &dir, &format!("daily {i}"), 2).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let files: Vec<_> = std::fs::read_dir(dir.join("backups")).unwrap().collect();
        assert_eq!(files.len(), 2);
        let copy = Connection::open(files[0].as_ref().unwrap().path()).unwrap();
        let n: i64 = copy.query_row("SELECT x FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 7);
        drop(copy);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
