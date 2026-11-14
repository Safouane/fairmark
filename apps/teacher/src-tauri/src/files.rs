//! File access for the teacher app: writing exports chosen through the "Save as" dialog,
//! and reading student answer files from a USB stick, a folder or the LocalSend inbox.

use base64::Engine;
use serde::Serialize;
use std::path::Path;
use std::time::UNIX_EPOCH;

/// Only document types the app produces may be written.
const ALLOWED: &[&str] = &["html", "json", "csv", "xlsx", "pdf", "zip"];
/// An answer file is a few KB; anything larger is not one.
const MAX_SUBMISSION_BYTES: u64 = 2 * 1024 * 1024;
/// Folder scans stop here (a USB stick may hold unrelated files).
const MAX_FILES: usize = 5_000;
const MAX_DEPTH: usize = 4;

fn check_ext(path: &Path) -> Result<(), String> {
    let ext = path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default();
    if ALLOWED.contains(&ext.as_str()) {
        Ok(())
    } else {
        Err(format!("Refusing to write a .{ext} file"))
    }
}

pub fn write(path: &str, contents: &[u8]) -> Result<(), String> {
    let p = Path::new(path);
    check_ext(p)?;
    std::fs::write(p, contents).map_err(|e| format!("Cannot write {path}: {e}"))
}

#[tauri::command]
pub async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write(&path, contents.as_bytes())).await.map_err(|e| e.to_string())?
}

/// Binary exports (xlsx, pdf) arrive base64-encoded from the webview.
#[tauri::command]
pub async fn write_binary_file(path: String, base64: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD.decode(base64.as_bytes()).map_err(|e| e.to_string())?;
        write(&path, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FoundFile {
    path: String,
    name: String,
    size: u64,
    modified_ms: u64,
    /// `path|size|modified` — lets the inbox watcher skip files it already read.
    key: String,
    text: Option<String>,
}

fn is_candidate(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.ends_with(".efsub.json") || n.ends_with(".json")
}

fn walk(dir: &Path, depth: usize, known: &std::collections::HashSet<String>, out: &mut Vec<FoundFile>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if out.len() >= MAX_FILES {
            return;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            let hidden = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.') || n.eq_ignore_ascii_case("System Volume Information"));
            if depth < MAX_DEPTH && !hidden {
                walk(&path, depth + 1, known, out);
            }
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        if !is_candidate(&name) || meta.len() > MAX_SUBMISSION_BYTES {
            continue;
        }
        let modified_ms = meta.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        let path_str = path.to_string_lossy().into_owned();
        let key = format!("{path_str}|{}|{modified_ms}", meta.len());
        if known.contains(&key) {
            continue;
        }
        // Files still being written by LocalSend may fail to read: they are picked up on the next scan.
        let text = std::fs::read(&path).ok().and_then(|b| String::from_utf8(b).ok());
        out.push(FoundFile { path: path_str, name, size: meta.len(), modified_ms, key, text });
    }
}

pub fn scan(dir: &str, known: &[String]) -> Result<Vec<FoundFile>, String> {
    let root = Path::new(dir);
    if !root.is_dir() {
        return Err(format!("Not a folder: {dir}"));
    }
    let known: std::collections::HashSet<String> = known.iter().cloned().collect();
    let mut out = Vec::new();
    walk(root, 0, &known, &mut out);
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Reads candidate answer files (*.json, ≤ 2 MB) from a folder and its subfolders.
#[tauri::command]
pub async fn read_submission_files(dir: String, known: Option<Vec<String>>) -> Result<Vec<FoundFile>, String> {
    tauri::async_runtime::spawn_blocking(move || scan(&dir, &known.unwrap_or_default())).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("fairmark-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_allowed_types_only() {
        let dir = temp("files");
        let ok = dir.join("Contrôle_TC-3_v1.html");
        write(ok.to_str().unwrap(), "<!doctype html>é".as_bytes()).unwrap();
        assert_eq!(std::fs::read_to_string(&ok).unwrap(), "<!doctype html>é");
        assert!(write(dir.join("evil.exe").to_str().unwrap(), b"x").is_err());
        assert!(write(dir.join("noext").to_str().unwrap(), b"x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn scans_answer_files_recursively_and_skips_known_ones() {
        let dir = temp("scan");
        std::fs::create_dir_all(dir.join("TC-3")).unwrap();
        std::fs::write(dir.join("a.efsub.json"), "{\"a\":1}").unwrap();
        std::fs::write(dir.join("TC-3").join("b.efsub.json"), "{\"b\":2}").unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        std::fs::write(dir.join("big.json"), vec![b' '; (MAX_SUBMISSION_BYTES + 1) as usize]).unwrap();
        let found = scan(dir.to_str().unwrap(), &[]).unwrap();
        let mut names: Vec<&str> = found.iter().map(|f| f.name.as_str()).collect();
        names.sort();
        assert_eq!(names, ["a.efsub.json", "b.efsub.json"]);
        assert_eq!(found.len(), 2);
        assert!(found.iter().all(|f| f.text.is_some()));
        let keys: Vec<String> = found.iter().map(|f| f.key.clone()).collect();
        assert!(scan(dir.to_str().unwrap(), &keys).unwrap().is_empty());
        assert!(scan(dir.join("missing").to_str().unwrap(), &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_binary_exports() {
        let dir = temp("bin");
        let p = dir.join("notes.xlsx");
        let b64 = base64::engine::general_purpose::STANDARD.encode([0x50u8, 0x4b, 0x03, 0x04]);
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).unwrap();
        write(p.to_str().unwrap(), &bytes).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), vec![0x50, 0x4b, 0x03, 0x04]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
