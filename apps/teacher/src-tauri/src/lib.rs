mod db;
mod files;
mod workbook;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // %APPDATA%\app.fairmark.teacher on Windows: always user-writable (v1 audit finding D13).
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            app.manage(db::Database::open(data_dir)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![db::db_select, db::db_batch, db::db_backup, db::app_info, workbook::read_workbook, files::write_text_file, files::write_binary_file, files::read_submission_files])
        .run(tauri::generate_context!())
        .expect("error while running Fairmark");
}
