// A folder picked for a terminal's copy, in the system's own dialog (PLAN.md M31, "The copies"):
// the page asks with `pick_folder`, the dialog opens, and the folder's path is all the page gets
// back. The page sends that path to the backend's POST /api/terminals/folder, which looks at it
// and refuses what never goes into a container; nothing here reads a file. Through Tauri's dialog
// plugin, whose own commands the page is granted none of (capabilities/default.json): only this.

use std::sync::mpsc;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// The system's dialog for one folder. The path, or nothing when I closed it without one.
#[tauri::command]
pub(crate) async fn pick_folder(app: AppHandle) -> Option<String> {
    let (picked, chosen) = mpsc::channel();
    // The dialog runs on the main thread, as each system wants; this waits off it.
    app.dialog().file().set_title("A folder to copy into the terminal").pick_folder(move |folder| {
        let _ = picked.send(folder.and_then(|path| path.into_path().ok()).map(|path| path.display().to_string()));
    });
    tauri::async_runtime::spawn_blocking(move || chosen.recv().ok().flatten()).await.ok().flatten()
}
