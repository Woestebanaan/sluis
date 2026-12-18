// Tauri's own build step: it reads tauri.conf.json and the capabilities (PLAN.md milestone 25).
// It also makes a permission for each of the shell's own commands (updates.rs, PLAN.md M27 step
// 9c; screenshot.rs, the bug report's; folders.rs, a terminal's folder; system_settings.rs, the
// Mac's Local Network setting), so the page reaches one only where capabilities/default.json
// names it: with an app manifest, every command of the app's needs that.
fn main() {
    let commands = tauri_build::AppManifest::new().commands(&["update_state", "update_mode", "update_look", "update_restart", "screenshot", "pick_folder", "open_local_network_settings"]);
    if let Err(error) = tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)) {
        panic!("tauri's build step failed: {error:#}");
    }
}
