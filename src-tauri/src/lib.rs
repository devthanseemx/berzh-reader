use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;

#[derive(Default)]
struct DroppedFiles(Mutex<HashSet<PathBuf>>);

struct StartupFiles(Mutex<Vec<PathBuf>>);

fn remember_dropped_paths(dropped_files: &DroppedFiles, paths: &[PathBuf]) {
    if let Ok(mut dropped_files) = dropped_files.0.lock() {
        dropped_files.extend(
            paths
                .iter()
                .filter_map(|path| std::fs::canonicalize(path).ok()),
        );
    }
}

#[tauri::command]
fn take_startup_files(
    startup_files: tauri::State<'_, StartupFiles>,
) -> Result<Vec<String>, String> {
    let mut startup_files = startup_files
        .0
        .lock()
        .map_err(|_| "Could not read startup PDF files.".to_string())?;
    Ok(std::mem::take(&mut *startup_files)
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
fn read_dropped_pdf(
    path: String,
    dropped_files: tauri::State<'_, DroppedFiles>,
) -> Result<tauri::ipc::Response, String> {
    let file_path = Path::new(&path);
    if !file_path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        return Err("Only PDF files can be opened.".to_string());
    }

    let resolved_path = std::fs::canonicalize(file_path)
        .map_err(|error| format!("Could not resolve dropped PDF path: {error}"))?;
    let is_dropped = dropped_files
        .0
        .lock()
        .map_err(|_| "Could not verify dropped file.".to_string())?
        .contains(&resolved_path);
    if !is_dropped {
        return Err("Drop the PDF onto Berzh Reader before opening it.".to_string());
    }

    let metadata = std::fs::metadata(&resolved_path)
        .map_err(|error| format!("Could not access dropped PDF: {error}"))?;
    if !metadata.is_file() {
        return Err("The dropped path is not a file.".to_string());
    }

    let bytes = std::fs::read(&resolved_path)
        .map_err(|error| format!("Could not read dropped PDF: {error}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup_files: Vec<PathBuf> = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|path| {
            path.extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
        })
        .collect();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(DroppedFiles::default())
        .setup(move |app| {
            remember_dropped_paths(&app.state::<DroppedFiles>(), &startup_files);
            app.manage(StartupFiles(Mutex::new(startup_files)));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                remember_dropped_paths(&window.state::<DroppedFiles>(), paths);
            }
        })
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                remember_dropped_paths(&webview.state::<DroppedFiles>(), paths);
            }
        })
        .invoke_handler(tauri::generate_handler![
            read_dropped_pdf,
            take_startup_files
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
