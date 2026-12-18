// The shell of sluis's desktop app (PLAN.md milestone 25; docs/notes/desktop.md, "What the try
// found" and "The shell in the repository"): it makes this run's key, starts the bundled Node
// on the bundled backend (apps/desktop/dist), and opens one window on it. It holds no token and
// calls no tool: everything else is the backend's. It's built for a Mac, Windows and Linux
// (PLAN.md M27, step 7; docs/notes/desktop.md, "Windows, built on Linux" and "Linux, built on the
// runners"); what differs is marked `cfg(target_os = "macos")`, `cfg(windows)` or
// `cfg(target_os = "linux")`. With the `updater` feature, which every shape but the Mac App
// Store's has, it carries Tauri's updater too, and looks for new versions (updates.rs; PLAN.md
// M27, step 9). The Mac's cask moves the store's data out of its container on its first start
// (container.rs; PLAN.md M27, step 9e). While it runs, it shows what the backend's jobs found as
// the system's own notifications, and a click on one opens it in the window (notifications.rs;
// PLAN.md M27, step 8).
//
// Node's life is tied to this app's from both sides. The app holds the other end of Node's
// standard input and never writes to it, so when the app goes, however it goes, Node sees the
// end and stops by itself (SLUIS_STOP_WITH_STDIN). And the window opens only once this app's
// own Node answers with this run's key: a port that answers isn't enough, since another sluis
// or another program may hold it. When Node ends by itself, a window says so, with its last
// lines.
//
// The window is the app's and nothing else's. A link out of it (the item in its tool, a link in
// a description) asks for a new window, and gets my own browser instead: see for_my_browser.
//
// The window has no title bar of its own: the page's top bar is it (TITLE_BAR). The page may ask
// this app to move the window and to zoom it, for the four things of updates.rs, and for a
// screenshot of what it shows, for a bug report (screenshot.rs; capabilities/default.json), and to
// pick a folder for a terminal's copy in the system's dialog (folders.rs), and on a Mac to open
// System Settings at Local Network (system_settings.rs); on Windows and Linux also to minimize, maximize and close it,
// since the window's buttons are the page's there (capabilities/window-buttons.json); and no
// more, and only the page at the app's own address may.

// On Windows a program is a console program unless it says otherwise, and then a console window
// opens beside the app's own.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod container;
mod downloads;
mod folders;
mod notifications;
mod screenshot;
mod system_settings;
mod updates;

#[cfg(any(target_os = "linux", test))]
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
#[cfg(target_os = "macos")]
use tauri::{LogicalPosition, TitleBarStyle};

/// Where this app's Node listens, and the only page the window shows (capabilities/default.json).
const PORT: u16 = 8780;
const START_TIMEOUT: Duration = Duration::from_secs(60);
/// How long Node gets to stop, when quitting or restarting for an update: the changes under way
/// (an apply among them) get 30 seconds, then the jobs another 30 (apps/desktop/src/desktop.ts,
/// CHANGES_DEADLINE_MS; apps/worker's stop), then the database closes. Killed after this, it
/// would leave the database as a crash does.
const STOP_TIMEOUT: Duration = Duration::from_secs(75);

/// Tells the page, before it loads, that its top bar is this window's title bar, and on which
/// system (`SYSTEM`, which `title_bar` fills in). The page then keeps room for the Mac's three
/// buttons at the bar's left end, or on Windows and Linux draws the app's icon at the bar's left
/// end and the window's own three buttons at its right, and marks the bar as the part that moves
/// the window (apps/web/src/lib/title-bar.ts, top-bar.tsx, window-buttons.tsx, index.css). It
/// doesn't count on the root element being there when it runs: where it isn't yet, it waits for it.
const TITLE_BAR: &str = r#"(function () {
  const mark = () => { document.documentElement.dataset.titleBar = "SYSTEM"; };
  if (document.documentElement) return mark();
  new MutationObserver((_, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    mark();
  }).observe(document, { childList: true });
})();"#;

/// Where the window's three buttons go, for a top bar 38 points tall (index.css: this follows
/// that height). Tao makes the title bar a button's height plus `y` tall, and the buttons keep
/// their distance to its lower edge: measured on macOS 27.2, their middle is `y` less 2 from the
/// top, so 21 puts it at 19, half the bar. 13 from the left edge is about their distance from
/// the top; the third one ends at 73 (docs/notes/desktop.md, "The top bar in the title bar").
#[cfg(target_os = "macos")]
const WINDOW_BUTTONS: (f64, f64) = (13.0, 21.0);

/// TITLE_BAR for one system: `mac`, `windows` or `linux`, the names the page knows.
fn title_bar(system: &str) -> String {
    TITLE_BAR.replace("SYSTEM", system)
}

/// This app's Node, until it has ended or the app has taken it to stop it; and where its log is.
struct Backend {
    child: Mutex<Option<Child>>,
    log: PathBuf,
}

enum Node {
    Running,
    Ended(ExitStatus),
    /// The app is quitting and stops Node itself.
    Taken,
}

fn node_now(app: &AppHandle) -> Node {
    let backend = app.state::<Backend>();
    let mut held = backend.child.lock().unwrap();
    let Some(child) = held.as_mut() else { return Node::Taken };
    match child.try_wait() {
        Ok(Some(status)) => {
            // It's gone and its number may be someone else's soon: nothing signals it after this.
            *held = None;
            Node::Ended(status)
        }
        _ => Node::Running,
    }
}

/// 256 bits from the system's own source of randomness, which every system has (Windows has no
/// /dev/urandom).
fn make_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("no randomness");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The status the port gives a request that carries `key`, if anything answers there at all.
fn status_with(key: &str) -> Option<u16> {
    let mut stream = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], PORT)), Duration::from_millis(200)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok()?;
    let request = format!("GET /api/meta HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nCookie: sluis_key={key}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).ok()?;
    let mut head = [0u8; 12];
    stream.read_exact(&mut head).ok()?;
    std::str::from_utf8(&head).ok()?.strip_prefix("HTTP/1.1 ")?.parse().ok()
}

/// Whether what answers on the port is this app's own Node: it takes this run's key and refuses
/// another. Another sluis refuses both, and a program that says yes to everything takes both.
fn my_node_answers(key: &str) -> bool {
    status_with(key) == Some(200) && status_with(&"0".repeat(64)) == Some(401)
}

fn last_lines(log: &Path, count: usize) -> String {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    let lines: Vec<&str> = text.lines().filter(|line| !line.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(count)..].join("\n")
}

/// A window that says what went wrong with Node, in place of the app's own, with the log's last lines.
fn show_problem(app: &AppHandle, title: &str, what: &str) {
    let log = app.state::<Backend>().log.clone();
    let lines = last_lines(&log, 12);
    let said = if lines.is_empty() { "It wrote nothing before it ended.".to_string() } else { format!("Its last lines:\n\n{lines}") };
    show_message(app, title, &format!("{what}\n\n{said}\n\nThe whole log is in {}", log.display()));
}

/// A window that says something went wrong, in place of the app's own.
fn show_message(app: &AppHandle, title: &str, text: &str) {
    eprintln!("sluis: {title} {text}");
    let script = format!(
        "window.__SLUIS_PROBLEM__ = {{ title: {}, text: {} }};",
        serde_json::to_string(title).unwrap_or_default(),
        serde_json::to_string(&text).unwrap_or_default()
    );
    // The new window first: an app whose last window closes quits.
    if let Err(e) = WebviewWindowBuilder::new(app, "problem", WebviewUrl::App("index.html".into()))
        .title("sluis")
        .inner_size(760.0, 460.0)
        .initialization_script(script)
        .build()
    {
        eprintln!("sluis: the window that says so didn't open: {e}");
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.close();
    }
}

/// The address to hand my browser for a link that asks for a new window, or nothing when the
/// link gets no answer. Only a web address goes out: anyone in the tools can write a
/// description, and the system would start a program or open a file for other kinds of address.
/// The app's own address stays in as well: my browser doesn't hold this run's key, so the app
/// would only refuse it there.
fn for_my_browser(url: &Url) -> Option<&str> {
    let web = matches!(url.scheme(), "http" | "https");
    let this_machine = url.host_str().is_some_and(|host| {
        let host = host.trim_start_matches('[').trim_end_matches(']');
        host.eq_ignore_ascii_case("localhost") || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified())
    });
    let own = this_machine && url.port_or_known_default() == Some(PORT);
    (web && !own).then(|| url.as_str())
}

/// Opens a web address in my browser, with the Mac's own `open`. It's allowed from inside the
/// App Sandbox (docs/notes/desktop.md, "Links out of the window"). Not on the thread the window
/// runs on: the click shouldn't wait for it.
#[cfg(target_os = "macos")]
fn open_in_my_browser(address: String) {
    std::thread::spawn(move || match Command::new("/usr/bin/open").arg(&address).status() {
        Ok(status) if status.success() => {}
        Ok(status) => eprintln!("sluis: a link didn't open in the browser: open ended with {status}"),
        Err(e) => eprintln!("sluis: a link didn't open in the browser: open didn't start: {e}"),
    });
}

/// Opens a web address in my browser on Windows, with ShellExecuteW, as Explorer does for a
/// link. No command line in between: the address comes from what anyone wrote in a description,
/// and `cmd /c start` would take a `&` or `|` in it for a command of its own.
#[cfg(windows)]
fn open_in_my_browser(address: String) {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    std::thread::spawn(move || {
        let wide = |text: &str| text.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (verb, file) = (wide("open"), wide(&address));
        // SAFETY: both strings end in a zero and outlive the call; no window, parameters or folder are given.
        let result = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
        // More than 32 is success; anything else is the error's number (ShellExecuteW's documentation).
        let code = result as isize;
        if code <= 32 {
            eprintln!("sluis: a link didn't open in the browser: ShellExecuteW answered {code}");
        }
    });
}

/// Opens a web address in my browser on Linux, with `xdg-open`, which hands it to the browser the
/// desktop has as its default. The address is one argument of its own, with no shell in between.
#[cfg(target_os = "linux")]
fn open_in_my_browser(address: String) {
    std::thread::spawn(move || {
        let mut command = Command::new("xdg-open");
        command.arg(&address).stdin(Stdio::null());
        if let Ok(appdir) = std::env::var("APPDIR") {
            for (name, value) in outside_the_appimage(std::env::vars_os(), &appdir) {
                match value {
                    Some(value) => command.env(name, value),
                    None => command.env_remove(name),
                };
            }
        }
        match command.status() {
            Ok(status) if status.success() => {}
            Ok(status) => eprintln!("sluis: a link didn't open in the browser: xdg-open ended with {status}"),
            Err(e) => eprintln!("sluis: a link didn't open in the browser: xdg-open didn't start (xdg-utils installs it): {e}"),
        }
    });
}

/// What to change in the environment of a program started from inside an AppImage, so that it
/// sees the system as it is. The AppImage's start program put its own folders first in
/// LD_LIBRARY_PATH, PATH, XDG_DATA_DIRS and more, and pointed GTK's variables into itself: a
/// browser started with them may load the AppImage's libraries and fail. So every folder inside
/// it leaves the list it's in, a variable with nothing left goes, and so do the AppImage's own
/// variables and the theme its start script set (docs/notes/desktop.md, "Linux, built on the
/// runners"). A variable that isn't text is left as it is.
#[cfg(any(target_os = "linux", test))]
fn outside_the_appimage(vars: impl IntoIterator<Item = (OsString, OsString)>, appdir: &str) -> Vec<(String, Option<String>)> {
    const ITS_OWN: [&str; 5] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GTK_THEME"];
    let appdir = appdir.trim_end_matches('/');
    let inside = |entry: &str| entry == appdir || entry.strip_prefix(appdir).is_some_and(|rest| rest.starts_with('/'));
    let mut changes = Vec::new();
    for (name, value) in vars {
        let (Some(name), Some(value)) = (name.to_str(), value.to_str()) else { continue };
        if ITS_OWN.contains(&name) {
            changes.push((name.to_string(), None));
            continue;
        }
        if appdir.is_empty() || !value.split(':').any(inside) {
            continue;
        }
        // Empty entries go too: in PATH one would mean the folder a program happens to be in.
        let kept: Vec<&str> = value.split(':').filter(|entry| !entry.is_empty() && !inside(entry)).collect();
        changes.push((name.to_string(), (!kept.is_empty()).then(|| kept.join(":"))));
    }
    changes
}

/// Stops this app's Node, if it still runs, and waits for it: when the app quits, and before an
/// update is put in place (updates.rs). Closing its standard input is how Node is told to stop,
/// here as when the app is killed, and on Windows, which has no signal to ask a process to stop.
/// It lets the changes under way finish, then its jobs, and closes the database.
pub(crate) fn stop_node(app: &AppHandle) {
    let taken = app.state::<Backend>().child.lock().unwrap().take();
    let Some(mut child) = taken else { return };
    drop(child.stdin.take());
    let deadline = Instant::now() + STOP_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                eprintln!("sluis: node stopped: {status}");
                return;
            }
            _ if Instant::now() > deadline => {
                let _ = child.kill();
                eprintln!("sluis: node killed after {} s", STOP_TIMEOUT.as_secs());
                return;
            }
            _ => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// Waits for this app's own Node, opens the window on it, and keeps an eye on Node after.
fn open_when_ready(app: AppHandle, key: String) {
    let started = Instant::now();
    loop {
        match node_now(&app) {
            Node::Taken => return,
            Node::Ended(status) => return show_problem(&app, "sluis couldn't start", &format!("Its background process ended before it was ready ({status}).")),
            Node::Running => {}
        }
        if my_node_answers(&key) {
            break;
        }
        if started.elapsed() > START_TIMEOUT {
            return show_problem(&app, "sluis didn't start", &format!("Its background process hasn't answered in {} seconds. Quit sluis and open it again.", START_TIMEOUT.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    eprintln!("sluis: its own Node answered after {} ms", started.elapsed().as_millis());
    let url = format!("http://127.0.0.1:{PORT}/?sluis_key={key}").parse().unwrap();
    let builder = WebviewWindowBuilder::new(&app, "main", WebviewUrl::External(url)).title("sluis").inner_size(1280.0, 820.0);
    // The page's top bar is the title bar. On a Mac the window's own lies over it with no title in
    // it. On Windows and Linux the window has none at all, and the page draws the window's three
    // buttons in its top bar, and the app's icon at the bar's left end; Tauri gives a window without
    // decorations edges to resize it by. On Windows the shadow is what keeps it looking like a
    // window: the system's shadow, and rounded corners on Windows 11. Linux has no shadow to ask
    // for.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(LogicalPosition::new(WINDOW_BUTTONS.0, WINDOW_BUTTONS.1))
        .initialization_script(title_bar("mac"));
    #[cfg(windows)]
    let builder = builder.decorations(false).shadow(true).initialization_script(title_bar("windows"));
    #[cfg(target_os = "linux")]
    let builder = builder.decorations(false).initialization_script(title_bar("linux"));
    let window = builder
        // No second window, whatever the link: the answer is my browser or nothing.
        .on_new_window(|url, _features| {
            match for_my_browser(&url) {
                Some(address) => open_in_my_browser(address.to_string()),
                None => eprintln!("sluis: a link asked for a new window and isn't a web address outside the app, so nothing opened"),
            }
            NewWindowResponse::Deny
        })
        // A terminal's files from Files, saved in Downloads; no other download (downloads.rs).
        .on_download(|webview, event| match event {
            DownloadEvent::Requested { url, destination } => {
                if !downloads::allowed(&url, PORT) {
                    eprintln!("sluis: the page asked to save something that isn't a terminal's file, so nothing was saved");
                    return false;
                }
                downloads::begun(&url, destination.clone());
                true
            }
            DownloadEvent::Finished { url, success, .. } => {
                downloads::ended(webview.app_handle(), &url, success);
                true
            }
            _ => true,
        })
        .build();
    if let Err(e) = window {
        eprintln!("sluis: the window didn't open: {e}");
    }
    notifications::keep_showing(app.clone(), key);
    loop {
        std::thread::sleep(Duration::from_millis(500));
        match node_now(&app) {
            Node::Taken => return,
            Node::Ended(status) => return show_problem(&app, "sluis stopped", &format!("Its background process ended ({status}), so the window had nothing left to show. Quit sluis and open it again; nothing you saved is lost.")),
            Node::Running => {}
        }
    }
}

fn main() {
    // The system's notifications (notifications.rs): the page may ask only whether they're allowed,
    // which the plugin's own script in it does (capabilities/default.json).
    let builder = tauri::Builder::default().plugin(tauri_plugin_notification::init());
    // The system's dialog for a folder to copy into a terminal (folders.rs). The page gets none of
    // the plugin's own commands (capabilities/default.json), only pick_folder.
    let builder = builder.plugin(tauri_plugin_dialog::init());
    // The updater, in every shape but the Mac App Store's (Cargo.toml, the `updater` feature;
    // PLAN.md M27, step 9). It checks what it downloads against the public key in
    // tauri.conf.json, and looks where its `endpoints` say. The page can't reach it:
    // capabilities/default.json grants none of its commands, only updates.rs's four.
    #[cfg(feature = "updater")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    let app = builder
        .invoke_handler(tauri::generate_handler![updates::update_state, updates::update_mode, updates::update_look, updates::update_restart, screenshot::screenshot, folders::pick_folder, system_settings::open_local_network_settings])
        .setup(move |app| {
            // Before any notification shows: one shown before the handler exists reports no click.
            notifications::on_click(app.handle());
            let key = make_key();
            let folder = app.path().app_data_dir()?;
            // Before the data folder is made: an empty one would keep the data in the container.
            #[cfg(target_os = "macos")]
            {
                let identifier = app.config().identifier.clone();
                let home = app.path().home_dir()?;
                match container::from_the_container(&home, &folder, &identifier) {
                    Ok(moved) if !moved.is_empty() => eprintln!("sluis: moved {} out of the store's container", moved.join(", ")),
                    Ok(_) => {}
                    Err(e) => {
                        // Node doesn't start: on an empty folder it would make a new database.
                        let old = container::container_folder(&home, &identifier);
                        app.manage(Backend { child: Mutex::new(None), log: folder.join("backend.log") });
                        show_message(
                            app.handle(),
                            "sluis couldn't move its data",
                            &format!(
                                "This sluis keeps its data in {}, and the Mac App Store's sluis kept it in {}. Moving it failed: {e}.\n\n\
                                 If macOS asked whether sluis may use another app's data, quit sluis, open it again and allow it. \
                                 Or move the folder named data, and any named data-before-…, yourself, from the second folder to the first, then open sluis again. Nothing was changed or lost.",
                                folder.display(),
                                old.display()
                            ),
                        );
                        return Ok(());
                    }
                }
            }
            let data = folder.join("data");
            std::fs::create_dir_all(&data)?;
            // Beside the data folder, read before Node starts: whether to ask the network at all.
            app.manage(updates::Updates::new(&app.path().app_data_dir()?, app.package_info().version.to_string()));
            let backend = app.path().resolve("backend/desktop.mjs", tauri::path::BaseDirectory::Resource)?;
            // Tauri puts the bundled Node beside this app's own program, as `sluis-node` (`.exe` on
            // Windows): Linux's packages put it in /usr/bin, where `node` is the system's own.
            let node = std::env::current_exe()?.parent().unwrap().join(format!("sluis-node{}", std::env::consts::EXE_SUFFIX));
            let log_path = app.path().app_data_dir()?.join("backend.log");
            let log = std::fs::File::create(&log_path)?;
            eprintln!("sluis: node={} backend={} data={} log={}", node.display(), backend.display(), data.display(), log_path.display());
            let mut command = Command::new(&node);
            command
                .arg(&backend)
                .env("SLUIS_KEY", &key)
                .env("SLUIS_DATA_DIR", &data)
                .env("SLUIS_STOP_WITH_STDIN", "true")
                // A pipe this app holds and never writes to. It closes when the app is gone.
                .stdin(Stdio::piped())
                .stdout(log.try_clone()?)
                .stderr(log);
            // Node is a console program: without this, Windows opens a console window for it.
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                command.creation_flags(CREATE_NO_WINDOW);
            }
            let child = command.spawn().map_err(|e| format!("Node didn't start from {}: {e}", node.display()))?;
            eprintln!("sluis: node pid {}", child.id());
            app.manage(Backend { child: Mutex::new(Some(child)), log: log_path });
            let handle = app.handle().clone();
            std::thread::spawn(move || open_when_ready(handle, key));
            updates::keep_looking(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("tauri didn't build");
    app.run(|handle, event| {
        // Quitting, and the restart for an update after it has stopped Node itself.
        if let RunEvent::Exit = event {
            stop_node(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(address: &str) -> Option<String> {
        for_my_browser(&address.parse().unwrap()).map(str::to_string)
    }

    #[test]
    fn a_web_address_goes_to_my_browser() {
        assert_eq!(answer("https://dev.azure.com/org/project/_workitems/edit/12"), Some("https://dev.azure.com/org/project/_workitems/edit/12".into()));
        assert_eq!(answer("http://jira.example/browse/SHOP-14?focus=1#comment"), Some("http://jira.example/browse/SHOP-14?focus=1#comment".into()));
        // Something else on this Mac, on another port, is a web address like any other.
        assert_eq!(answer("http://localhost:3000/"), Some("http://localhost:3000/".into()));
    }

    #[test]
    fn nothing_but_a_web_address_goes_out() {
        for address in ["file:///Applications/Calculator.app", "javascript:alert(1)", "mailto:someone@example.com", "x-apple.systempreferences:com.apple.preference", "data:text/html,hello", "about:blank", "ftp://example.com/file"] {
            assert_eq!(answer(address), None, "{address}");
        }
    }

    #[test]
    fn the_apps_own_address_stays_in() {
        for address in [
            format!("http://127.0.0.1:{PORT}/api/attachments/file-1"),
            format!("http://localhost:{PORT}/"),
            format!("http://LOCALHOST:{PORT}/"),
            format!("http://127.1:{PORT}/"),
            format!("http://2130706433:{PORT}/"),
            format!("http://[::1]:{PORT}/"),
            format!("http://0.0.0.0:{PORT}/"),
            format!("https://127.0.0.1:{PORT}/"),
        ] {
            assert_eq!(answer(&address), None, "{address}");
        }
    }

    fn outside(vars: &[(&str, &str)], appdir: &str) -> Vec<(String, Option<String>)> {
        let mut changes = outside_the_appimage(vars.iter().map(|(name, value)| (OsString::from(name), OsString::from(value))), appdir);
        changes.sort();
        changes
    }

    #[test]
    fn a_browser_started_from_the_appimage_gets_the_systems_folders() {
        let appdir = "/tmp/.mount_sluisAb12";
        // What the AppImage's two start programs set (AppImageKit's AppRun.c and Tauri's GTK plugin), and some of mine.
        let vars = [
            ("APPDIR", appdir),
            ("APPIMAGE", "/home/me/Apps/sluis.AppImage"),
            ("ARGV0", "./sluis.AppImage"),
            ("OWD", "/home/me"),
            ("GTK_THEME", "Adwaita:light"),
            ("PATH", "/tmp/.mount_sluisAb12/usr/bin/:/tmp/.mount_sluisAb12/usr/sbin/:/tmp/.mount_sluisAb12/bin/:/usr/local/bin:/usr/bin:/bin"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_sluisAb12/usr/lib/:/tmp/.mount_sluisAb12/usr/lib/x86_64-linux-gnu/:"),
            ("XDG_DATA_DIRS", "/tmp/.mount_sluisAb12/usr/share:/usr/share:/tmp/.mount_sluisAb12/usr/share/:/usr/local/share:/usr/share"),
            ("GDK_PIXBUF_MODULE_FILE", "/tmp/.mount_sluisAb12/usr/lib/gdk-pixbuf-2.0/2.10.0/loaders.cache"),
            ("GTK_DATA_PREFIX", "/tmp/.mount_sluisAb12"),
            ("PYTHONHOME", "/tmp/.mount_sluisAb12/usr/"),
            ("HOME", "/home/me"),
            ("WAYLAND_DISPLAY", "wayland-0"),
            ("BROWSER", "firefox"),
        ];
        let some = |value: &str| Some(value.to_string());
        let expected: Vec<(String, Option<String>)> = vec![
            ("APPDIR".into(), None),
            ("APPIMAGE".into(), None),
            ("ARGV0".into(), None),
            ("GDK_PIXBUF_MODULE_FILE".into(), None),
            ("GTK_DATA_PREFIX".into(), None),
            ("GTK_THEME".into(), None),
            ("LD_LIBRARY_PATH".into(), None),
            ("OWD".into(), None),
            ("PATH".into(), some("/usr/local/bin:/usr/bin:/bin")),
            ("PYTHONHOME".into(), None),
            ("XDG_DATA_DIRS".into(), some("/usr/share:/usr/local/share:/usr/share")),
        ];
        assert_eq!(outside(&vars, appdir), expected);
        assert_eq!(outside(&vars, &format!("{appdir}/")), expected);
    }

    #[test]
    fn the_title_bar_script_names_the_system_the_page_knows() {
        for system in ["mac", "windows", "linux"] {
            let script = title_bar(system);
            assert!(script.contains(&format!("dataset.titleBar = \"{system}\";")), "{script}");
            assert!(!script.contains("SYSTEM"), "{script}");
        }
    }

    #[test]
    fn a_folder_beside_the_appimage_isnt_inside_it() {
        let vars = [("PATH", "/tmp/.mount_sluisAb123/bin:/usr/bin"), ("XDG_DATA_DIRS", "/usr/share:")];
        assert_eq!(outside(&vars, "/tmp/.mount_sluisAb12"), vec![]);
    }
}
