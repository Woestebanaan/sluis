// Downloads in the app's window (PLAN.md M31, "How the work comes home"): a terminal's files, one
// or as a .tar, from Files on the Terminals page, and the namespace's file that Settings ›
// Terminals saves to make a cluster ready. A browser saves a download by itself; a web
// view saves nothing unless its app says where (WKWebView cancels it otherwise). This says: the
// system's Downloads folder, under the name the backend gave, numbered when one is there already,
// as each system's web view proposes it. Only from the app's own address and those routes:
// nothing else the page could link to is saved. When it's saved, a notification
// says where, since the window has no download bar.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Url};

/// Where each download under way goes, by its address: a Mac doesn't say it again at its end.
static UNDER_WAY: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

/// The file Settings › Terminals saves, which makes a cluster's namespace ready.
const NAMESPACE_FILE: &str = "/api/terminals/namespace-file";

/// Whether an address is one of the terminals' downloads at the app's own address: a terminal's
/// files, or the namespace's file.
pub(crate) fn allowed(url: &Url, port: u16) -> bool {
    let path = url.path();
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(port)
        && (path == NAMESPACE_FILE || (path.starts_with("/api/terminals/") && (path.ends_with("/files/one") || path.ends_with("/files/archive"))))
}

/// A download begins, to where the web view proposed: kept for its end.
pub(crate) fn begun(url: &Url, destination: PathBuf) {
    if let Ok(mut under_way) = UNDER_WAY.lock() {
        under_way.get_or_insert_with(HashMap::new).insert(url.to_string(), destination);
    }
}

/// A download ended: a notification says where it is, or that it didn't come.
pub(crate) fn ended(app: &AppHandle, url: &Url, success: bool) {
    let Some(destination) = UNDER_WAY.lock().ok().and_then(|mut under_way| under_way.as_mut().and_then(|map| map.remove(url.as_str()))) else { return };
    let name = destination.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let folder = destination.parent().and_then(|folder| folder.file_name()).map(|folder| folder.to_string_lossy().into_owned()).unwrap_or_default();
    if success {
        crate::notifications::tell(app, "Downloaded", &format!("{name} is in {folder}."));
    } else {
        let again = if url.path() == NAMESPACE_FILE { "Save it again in Settings, under Terminals." } else { "Try again from Files." };
        crate::notifications::tell(app, "Not downloaded", &format!("{name} didn't come. {again}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_only_the_terminals_downloads_and_the_namespaces_file_at_the_apps_own_address() {
        let at = |address: &str| allowed(&address.parse().unwrap(), 8780);
        assert!(at("http://127.0.0.1:8780/api/terminals/ab12/files/one?path=shop%2Fa.txt"));
        assert!(at("http://127.0.0.1:8780/api/terminals/ab12/files/archive?which=all"));
        assert!(at("http://127.0.0.1:8780/api/terminals/namespace-file"));
        assert!(!at("http://127.0.0.1:8780/api/terminals/namespace-file/more"));
        assert!(!at("http://127.0.0.1:8780/api/terminals/ab12/stream"));
        assert!(!at("http://127.0.0.1:8780/api/export"));
        assert!(!at("http://127.0.0.1:9999/api/terminals/ab12/files/one"));
        assert!(!at("https://example.com/api/terminals/ab12/files/one"));
        assert!(!at("http://localhost:8780/api/terminals/ab12/files/one"));
    }
}
