//! Reads spreadsheets (xlsx, xlsm, xls, ods) into plain cells for the roster importer.
//! Old binary .xls exports from Massar are supported; nothing leaves the machine.

use calamine::{open_workbook_auto, Data, Reader};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug)]
pub struct Sheet {
    name: String,
    rows: Vec<Vec<Value>>,
}

/// Upper bound per sheet: a class list is ~50 rows; this only guards against wrong files.
const MAX_ROWS: usize = 5_000;
const MAX_COLS: usize = 40;

fn cell(d: &Data) -> Value {
    match d {
        Data::Empty | Data::Error(_) => Value::Null,
        Data::String(s) => Value::String(s.clone()),
        Data::Float(f) => {
            if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
                Value::from(*f as i64)
            } else {
                Value::from(*f)
            }
        }
        Data::Int(i) => Value::from(*i),
        Data::Bool(b) => Value::Bool(*b),
        Data::DateTime(dt) => Value::String(dt.to_string()),
        Data::DateTimeIso(s) | Data::DurationIso(s) => Value::String(s.clone()),
    }
}

pub fn read(path: &str) -> Result<Vec<Sheet>, String> {
    let mut book = open_workbook_auto(path).map_err(|e| format!("Cannot open spreadsheet: {e}"))?;
    let names = book.sheet_names().to_vec();
    let mut sheets = Vec::with_capacity(names.len());
    for name in names {
        let range = match book.worksheet_range(&name) {
            Ok(r) => r,
            Err(_) => continue, // chart sheets and the like
        };
        let rows = range
            .rows()
            .take(MAX_ROWS)
            .map(|r| r.iter().take(MAX_COLS).map(cell).collect())
            .collect();
        sheets.push(Sheet { name, rows });
    }
    if sheets.is_empty() {
        return Err("The spreadsheet has no readable sheets".into());
    }
    Ok(sheets)
}

#[tauri::command]
pub async fn read_workbook(path: String) -> Result<Vec<Sheet>, String> {
    // Parsing can take a moment on large files: keep it off the UI thread.
    tauri::async_runtime::spawn_blocking(move || read(&path)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_missing_files_with_a_message() {
        let err = read("does-not-exist.xlsx").unwrap_err();
        assert!(err.contains("Cannot open spreadsheet"));
    }

    #[test]
    fn reads_a_massar_style_export() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/massar_sample.xlsx");
        let sheets = read(path).unwrap();
        assert_eq!(sheets.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["TC-3", "1BAC-SE-2"]);
        let tc3 = &sheets[0];
        // header block in rows 1–10, first student on row 11 (index 10)
        assert_eq!(tc3.rows[0][0], Value::from("المملكة المغربية"));
        assert_eq!(tc3.rows[10], vec![Value::from(1), Value::from("J130012345"), Value::from("El Amrani"), Value::from("Yasmine")]);
        assert_eq!(tc3.rows.len(), 13);
    }

    #[test]
    fn converts_cells() {
        assert_eq!(cell(&Data::Float(12.0)), Value::from(12));
        assert_eq!(cell(&Data::Float(12.5)), Value::from(12.5));
        assert_eq!(cell(&Data::String("Tazi".into())), Value::from("Tazi"));
        assert_eq!(cell(&Data::Empty), Value::Null);
    }
}
