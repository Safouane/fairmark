//! Writes files the teacher chose through the native "Save as" dialog (exam pages, exports).

use std::path::Path;

/// Only document types the app produces may be written.
const ALLOWED: &[&str] = &["html", "json", "csv", "xlsx", "pdf", "zip"];

pub fn write(path: &str, contents: &str) -> Result<(), String> {
    let p = Path::new(path);
    let ext = p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default();
    if !ALLOWED.contains(&ext.as_str()) {
        return Err(format!("Refusing to write a .{ext} file"));
    }
    std::fs::write(p, contents.as_bytes()).map_err(|e| format!("Cannot write {path}: {e}"))
}

#[tauri::command]
pub async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write(&path, &contents)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_allowed_types_only() {
        let dir = std::env::temp_dir().join(format!("fairmark-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ok = dir.join("Contrôle_TC-3_v1.html");
        write(ok.to_str().unwrap(), "<!doctype html>é").unwrap();
        assert_eq!(std::fs::read_to_string(&ok).unwrap(), "<!doctype html>é");
        assert!(write(dir.join("evil.exe").to_str().unwrap(), "x").is_err());
        assert!(write(dir.join("noext").to_str().unwrap(), "x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
