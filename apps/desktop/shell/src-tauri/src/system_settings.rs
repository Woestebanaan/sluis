// The Mac's System Settings at Privacy & Security › Local Network, at the page's ask (PLAN.md
// M31, "Settings › Terminals"): macOS lets an app reach an address on the local network, such as
// Minikube's, only once it's switched on there, and till then the cluster just doesn't answer it.
// The page asks with `open_local_network_settings` and gets nothing back. The address is this
// file's own, never one the page sends, so the rule that only a web address leaves the window
// (main.rs, `for_my_browser`) stays as it is. Windows and Linux have no such setting: there it
// does nothing, and the page doesn't offer it.

/// System Settings › Privacy & Security › Local Network.
#[cfg(target_os = "macos")]
const LOCAL_NETWORK: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";

/// Opens it with the Mac's own `open`, off the window's thread: the click shouldn't wait for it.
#[tauri::command]
pub(crate) fn open_local_network_settings() {
    #[cfg(target_os = "macos")]
    std::thread::spawn(|| match std::process::Command::new("/usr/bin/open").arg(LOCAL_NETWORK).status() {
        Ok(status) if status.success() => {}
        Ok(status) => eprintln!("sluis: System Settings didn't open at Local Network: open ended with {status}"),
        Err(e) => eprintln!("sluis: System Settings didn't open at Local Network: open didn't start: {e}"),
    });
}
