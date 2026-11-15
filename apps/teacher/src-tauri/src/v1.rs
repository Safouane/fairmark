//! Read-only access to an ExamForger v1 data folder (db.sqlite3 + media/) for the one-time import.
//! Only a fixed list of v1 tables can be read, and only image files under media/.

use base64::Engine;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const TABLES: &[&str] = &[
    "exam_manager_questionbank",
    "exam_manager_question",
    "exam_manager_questionoption",
    "exam_manager_exam",
    "exam_manager_exam_questions",
    "exam_manager_student",
    "exam_manager_studentresult",
];
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct V1Data {
    db_sha256: String,
    /// table → rows; a table missing from an old v1 version is absent.
    tables: HashMap<String, Vec<Map<String, Value>>>,
}

fn db_path(dir: &Path) -> Result<PathBuf, String> {
    let p = dir.join("db.sqlite3");
    if p.is_file() {
        Ok(p)
    } else {
        Err("No db.sqlite3 in this folder: choose the ExamForger folder".into())
    }
}

pub fn read(dir: &Path) -> Result<V1Data, String> {
    let path = db_path(dir)?;
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let db_sha256 = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    // read-only, and never the WAL of a running v1: open the file as it is
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|e| e.to_string())?;
    let mut tables = HashMap::new();
    for t in TABLES {
        if let Ok(rows) = crate::db::select(&conn, &format!("SELECT * FROM {t}"), &[]) {
            tables.insert((*t).to_string(), rows);
        }
    }
    if !tables.contains_key("exam_manager_question") {
        return Err("This database is not an ExamForger database".into());
    }
    Ok(V1Data { db_sha256, tables })
}

pub fn image(dir: &Path, rel: &str) -> Result<String, String> {
    let ext = Path::new(rel).extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default();
    if !["png", "jpg", "jpeg", "gif", "webp", "bmp"].contains(&ext.as_str()) || rel.contains("..") {
        return Err("Not an image".into());
    }
    let media = dir.join("media").canonicalize().map_err(|e| e.to_string())?;
    let p = media.join(rel).canonicalize().map_err(|e| e.to_string())?;
    if !p.starts_with(&media) {
        return Err("Outside the media folder".into());
    }
    if std::fs::metadata(&p).map_err(|e| e.to_string())?.len() > MAX_IMAGE_BYTES {
        return Err("Image too large".into());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(std::fs::read(&p).map_err(|e| e.to_string())?))
}

#[tauri::command]
pub async fn read_v1(dir: String) -> Result<V1Data, String> {
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&dir))).await.map_err(|e| e.to_string())?
}

/// One question image, base64 (null when the file is missing: the import reports it).
#[tauri::command]
pub async fn read_v1_image(dir: String, path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || Ok(image(Path::new(&dir), &path).ok())).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../packages/db/test-fixtures/v1")
    }

    #[test]
    fn reads_the_v1_fixture_tables_and_images_only() {
        let d = read(&fixture()).unwrap();
        assert_eq!(d.db_sha256.len(), 64);
        assert_eq!(d.tables["exam_manager_question"].len(), 8);
        assert_eq!(d.tables["exam_manager_studentresult"].len(), 5);
        let img = d.tables["exam_manager_question"].iter().find_map(|q| q.get("image").and_then(|v| v.as_str()).filter(|s| !s.is_empty())).unwrap().to_string();
        assert!(image(&fixture(), &img).unwrap().starts_with("iVBOR")); // PNG
        assert!(image(&fixture(), "../db.sqlite3").is_err());
        assert!(image(&fixture(), "question_images/missing.png").is_err());
        assert!(read(&fixture().join("media")).is_err());
    }
}
