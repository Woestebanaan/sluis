// Updates, the way VS Code does them (PLAN.md M27, step 9c; docs/notes/updates.md): the shell
// looks for a new version, downloads it in the background and checks its signature, and puts it
// in place when I click Restart to update. Nothing restarts by itself.
//
// The mode is mine, kept in `updates.json` beside the data folder, so it's known before the
// backend is up: automatically (a look 30 seconds after the start and every 6 hours), at the
// start only, or only when I ask. A look that finds a new version downloads it, whatever the
// mode. The download is kept in `update/` beside the data folder, until the restart puts it in
// place or a look finds nothing newer.
//
// How it's put in place depends on how sluis was installed: the Mac's app and the AppImage are
// replaced, Windows' installer runs; a `.deb` or `.rpm` is the system's to update (apt or dnf,
// from sluis's own repository, step 9e), so there the shell only says a new version is out. A
// build that isn't one of the packages doesn't update itself.
//
// The restart stops Node first, the way quitting does (main.rs, stop_node): the backend lets
// the changes under way finish, an apply among them, then its jobs, then closes the database.
// Only then is the new version put in place, since the Mac's app is swapped while the old one
// still runs from it.
//
// The page may ask for four things and no more (capabilities/default.json, for the app's own
// address): the state (update_state), the mode (update_mode), a look (update_look) and the
// restart (update_restart). Not the plugin's own commands, which would let the page download and
// install anything. The shell tells the page when the state changes, with a `sluis:update`
// event on its window. The agent can't reach the shell at all.

// Without the updater (the Mac App Store's shape), the schedule, the look and the download are
// never used: every copy is Off.
#![cfg_attr(not(feature = "updater"), allow(dead_code, unused_imports))]

use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::utils::config::BundleType;
use tauri::{AppHandle, Manager};

/// When the first look happens: after the start, not during it.
const FIRST_LOOK_AFTER: Duration = Duration::from_secs(30);
/// How often a look happens, automatically. Counted on the wall clock: a laptop that slept
/// through it looks when it wakes.
const LOOK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// How often the schedule is read again.
const TICK: Duration = Duration::from_secs(15);
/// How often the page is told how far a download is.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// When the shell looks for a new version (VS Code's `update.mode`).
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// A look 30 seconds after the start and every 6 hours.
    #[default]
    Automatic,
    /// A look 30 seconds after the start, and no more.
    Start,
    /// No request at all until I ask for a look.
    Manual,
}

/// Who puts a new version in place.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Installs {
    /// The app itself: the Mac's app, Windows' installer, the AppImage.
    App,
    /// The system's own updater: a `.deb` or an `.rpm`.
    System,
    /// Nobody: this copy doesn't update itself (`State::Off` says why).
    Not,
}

/// What the shell is doing about updates, as the page shows it.
#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum State {
    /// This copy doesn't update itself.
    Off { reason: String },
    /// No look yet since the start.
    Idle,
    Looking,
    UpToDate,
    Downloading { version: String, received: u64, total: Option<u64> },
    /// Downloaded and its signature checked: Restart to update.
    Ready { version: String },
    /// Out, for the system's own updater to bring (a `.deb` or an `.rpm`).
    Available { version: String },
    Restarting { version: String },
    /// The last look, download or install failed. `offline` when the network wasn't there: the
    /// page says that once, not at every look.
    Failed { reason: String, offline: bool },
}

/// All the page gets: the version that runs, the mode, who installs, when a look last got an
/// answer (milliseconds since 1970), and the state, whose fields sit beside these (its
/// `version` is the new one).
#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    current: String,
    mode: Mode,
    installs: Installs,
    last_look: Option<u64>,
    #[serde(flatten)]
    state: State,
}

/// What `updates.json` holds.
#[derive(Serialize, Deserialize, Default, PartialEq, Debug)]
#[serde(rename_all = "camelCase", default)]
struct Kept {
    mode: Mode,
    /// Why the last restart couldn't put the new version in place: said once, at the next start.
    #[serde(skip_serializing_if = "Option::is_none")]
    failed_install: Option<String>,
}

/// The shell's updates, held by the app (`app.manage`).
pub struct Updates {
    current: String,
    installs: Result<Installs, &'static str>,
    /// updates.json
    kept: PathBuf,
    /// Where a download is kept until the restart.
    folder: PathBuf,
    inner: Mutex<Inner>,
}

struct Inner {
    mode: Mode,
    state: State,
    /// When a look last got an answer.
    last_look: Option<u64>,
    /// When a look last began, answered or not: the schedule counts from it.
    last_try: Option<u64>,
    /// What the page was told last, so it isn't told the same twice.
    told: Option<Report>,
    /// The version found and downloaded, which the restart puts in place.
    #[cfg(feature = "updater")]
    pending: Option<tauri_plugin_updater::Update>,
}

const DEVELOPMENT: &str = "A development build of sluis doesn't update itself.";
const NOT_INSTALLED: &str = "This copy of sluis wasn't installed from one of its packages, so it doesn't update itself.";
const UNPACKED: &str = "This AppImage runs unpacked, so sluis can't replace it. Download the new one by hand.";
#[cfg_attr(feature = "updater", allow(dead_code))]
const NO_UPDATER: &str = "This copy of sluis was built without its updater, as the Mac App Store's is, so the store updates it.";

/// Who puts a new version in place, from how this copy was built and started: Tauri's bundler
/// marks each package's program with its kind (`bundle_type`), and an AppImage's start sets
/// `APPIMAGE` to its file, which is the file replaced. Else why nobody does.
fn how_it_installs(bundle: Option<BundleType>, appimage: Option<&OsStr>, exe: &Path, development: bool) -> Result<Installs, &'static str> {
    if development {
        return Err(DEVELOPMENT);
    }
    match bundle {
        Some(BundleType::Deb | BundleType::Rpm) => Ok(Installs::System),
        Some(BundleType::AppImage) if appimage.is_some_and(|file| !file.is_empty()) => Ok(Installs::App),
        Some(BundleType::AppImage) => Err(UNPACKED),
        Some(BundleType::Nsis | BundleType::Msi) => Ok(Installs::App),
        // On a Mac every build says App: only one inside an app's folder is one.
        Some(BundleType::App) if inside_an_app(exe) => Ok(Installs::App),
        _ => Err(NOT_INSTALLED),
    }
}

/// Whether a program is a Mac app's own: `<name>.app/Contents/MacOS/<program>`.
fn inside_an_app(exe: &Path) -> bool {
    let Some(macos) = exe.parent() else { return false };
    let Some(contents) = macos.parent() else { return false };
    let app = contents.parent();
    macos.file_name() == Some(OsStr::new("MacOS")) && contents.file_name() == Some(OsStr::new("Contents")) && app.is_some_and(|app| app.extension() == Some(OsStr::new("app")))
}

/// Whether the schedule says to look now. `since_start` is this run's; `last_try` and `now` are
/// the wall clock's, in milliseconds: a clock put back counts as time gone by.
fn look_due(mode: Mode, since_start: Duration, last_try: Option<u64>, now: u64) -> bool {
    if mode == Mode::Manual || since_start < FIRST_LOOK_AFTER {
        return false;
    }
    match (mode, last_try) {
        (_, None) => true,
        (Mode::Automatic, Some(last)) => u128::from(now.abs_diff(last)) >= LOOK_EVERY.as_millis(),
        _ => false,
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64)
}

/// The mode and anything else kept, or the defaults when there's no file yet or it can't be read.
fn read_kept(file: &Path) -> Kept {
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            eprintln!("sluis: {} isn't what sluis wrote there ({e}), so updates are automatic until a mode is picked again", file.display());
            Kept::default()
        }),
        Err(_) => Kept::default(),
    }
}

/// Written whole or not at all: into a file beside it first, then put in its place.
fn write_kept(file: &Path, kept: &Kept) -> std::io::Result<()> {
    let text = serde_json::to_vec_pretty(kept).map_err(std::io::Error::other)?;
    let beside = file.with_extension("json.part");
    std::fs::write(&beside, text)?;
    std::fs::rename(&beside, file)
}

/// The state a run begins in.
fn first_state(installs: Result<Installs, &str>, failed_install: Option<&str>) -> State {
    match (installs, failed_install) {
        (Err(reason), _) => State::Off { reason: reason.to_string() },
        (Ok(_), Some(reason)) => State::Failed { reason: reason.to_string(), offline: false },
        (Ok(_), None) => State::Idle,
    }
}

/// The file a downloaded version is kept in.
fn download_file(folder: &Path, version: &str) -> PathBuf {
    folder.join(format!("sluis-{version}.update"))
}

impl Updates {
    /// `beside` is the folder the data folder is in: updates.json and update/ go there.
    /// `current` is the version that runs.
    pub fn new(beside: &Path, current: String) -> Updates {
        #[cfg(feature = "updater")]
        let installs = how_it_installs(
            tauri::utils::platform::bundle_type(),
            std::env::var_os("APPIMAGE").as_deref(),
            &std::env::current_exe().unwrap_or_default(),
            cfg!(debug_assertions),
        );
        #[cfg(not(feature = "updater"))]
        let installs = Err(NO_UPDATER);
        Updates::with(beside, current, installs)
    }

    fn with(beside: &Path, current: String, installs: Result<Installs, &'static str>) -> Updates {
        let kept_file = beside.join("updates.json");
        let folder = beside.join("update");
        let kept = read_kept(&kept_file);
        let state = first_state(installs, kept.failed_install.as_deref());
        if kept.failed_install.is_some() {
            // Said once: this run shows it, and the next doesn't.
            let _ = write_kept(&kept_file, &Kept { mode: kept.mode, failed_install: None });
        }
        // The version that runs now was put in place: its download has done its work.
        let _ = std::fs::remove_file(download_file(&folder, &current));
        Updates {
            current,
            installs,
            kept: kept_file,
            folder,
            inner: Mutex::new(Inner {
                mode: kept.mode,
                state,
                last_look: None,
                last_try: None,
                told: None,
                #[cfg(feature = "updater")]
                pending: None,
            }),
        }
    }

    fn report_of(&self, inner: &Inner) -> Report {
        Report {
            current: self.current.clone(),
            mode: inner.mode,
            installs: *self.installs.as_ref().unwrap_or(&Installs::Not),
            last_look: inner.last_look,
            state: inner.state.clone(),
        }
    }

    pub fn report(&self) -> Report {
        self.report_of(&self.inner.lock().unwrap())
    }

    /// Tells the page what changed, if anything did, with a `sluis:update` event on its window.
    fn tell(&self, app: &AppHandle) {
        let report = {
            let mut inner = self.inner.lock().unwrap();
            let report = self.report_of(&inner);
            if inner.told.as_ref() == Some(&report) {
                return;
            }
            inner.told = Some(report.clone());
            report
        };
        let Some(window) = app.get_webview_window("main") else { return };
        let Ok(detail) = serde_json::to_string(&report) else { return };
        let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('sluis:update', {{ detail: {detail} }}));"));
    }

    fn set(&self, app: &AppHandle, state: State) {
        self.inner.lock().unwrap().state = state;
        self.tell(app);
    }

    fn set_mode(&self, mode: Mode) -> Result<(), String> {
        if let Err(reason) = self.installs {
            return Err(reason.to_string());
        }
        write_kept(&self.kept, &Kept { mode, failed_install: None }).map_err(|e| format!("The choice couldn't be saved in {}: {e}. Nothing changed.", self.kept.display()))?;
        self.inner.lock().unwrap().mode = mode;
        Ok(())
    }

    /// Begins a look, unless one is under way or there's no point: a version is being
    /// downloaded, is ready, or is being put in place. Says whether it began.
    fn begin_look(&self) -> bool {
        if self.installs.is_err() {
            return false;
        }
        let mut inner = self.inner.lock().unwrap();
        if matches!(inner.state, State::Looking | State::Downloading { .. } | State::Ready { .. } | State::Restarting { .. }) {
            return false;
        }
        inner.last_try = Some(now_ms());
        inner.state = State::Looking;
        true
    }

    /// Throws away the downloads kept, but `keep`'s.
    fn forget_downloads(&self, keep: Option<&Path>) {
        let Ok(entries) = std::fs::read_dir(&self.folder) else { return };
        for entry in entries.flatten() {
            if Some(entry.path().as_path()) != keep {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// The state, for the page.
#[tauri::command]
pub fn update_state(app: AppHandle) -> Report {
    app.state::<Updates>().report()
}

/// Picks the mode, kept in updates.json.
#[tauri::command]
pub fn update_mode(app: AppHandle, mode: Mode) -> Result<Report, String> {
    let updates = app.state::<Updates>();
    updates.set_mode(mode)?;
    updates.tell(&app);
    Ok(updates.report())
}

/// A look now, as Check for updates asks. It answers at once; the page is told how it goes.
#[tauri::command]
pub fn update_look(app: AppHandle) -> Report {
    let updates = app.state::<Updates>();
    #[cfg(feature = "updater")]
    if updates.begin_look() {
        updates.tell(&app);
        let handle = app.clone();
        tauri::async_runtime::spawn(async move { look(&handle).await });
    }
    updates.report()
}

/// Restart to update: puts the version downloaded in place and starts sluis again, after Node
/// has stopped. It answers at once; the window goes when the app does.
#[tauri::command]
pub fn update_restart(app: AppHandle) -> Result<Report, String> {
    #[cfg(feature = "updater")]
    {
        let updates = app.state::<Updates>();
        let update = {
            let mut inner = updates.inner.lock().unwrap();
            match (&inner.state, inner.pending.clone()) {
                (State::Ready { version }, Some(update)) => {
                    inner.state = State::Restarting { version: version.clone() };
                    update
                }
                _ => return Err("No new version is downloaded yet, so there's nothing to restart for.".into()),
            }
        };
        updates.tell(&app);
        let handle = app.clone();
        std::thread::spawn(move || put_in_place(&handle, update));
        Ok(updates.report())
    }
    #[cfg(not(feature = "updater"))]
    {
        let _ = app;
        Err(NO_UPDATER.into())
    }
}

/// Looks when the mode says to, for as long as the app runs. A copy that doesn't update itself
/// never asks the network anything.
pub fn keep_looking(app: AppHandle) {
    #[cfg(feature = "updater")]
    if app.state::<Updates>().installs.is_ok() {
        std::thread::spawn(move || {
            let started = Instant::now();
            loop {
                std::thread::sleep(TICK);
                let updates = app.state::<Updates>();
                let due = {
                    let inner = updates.inner.lock().unwrap();
                    look_due(inner.mode, started.elapsed(), inner.last_try, now_ms())
                };
                if due && updates.begin_look() {
                    updates.tell(&app);
                    tauri::async_runtime::block_on(look(&app));
                }
            }
        });
    }
    #[cfg(not(feature = "updater"))]
    let _ = app;
}

/// What went wrong, in words for the page, and whether it was the network that wasn't there.
#[cfg(feature = "updater")]
fn in_plain_words(error: &tauri_plugin_updater::Error) -> (String, bool) {
    use tauri_plugin_updater::Error;
    match error {
        Error::Reqwest(e) if e.is_connect() || e.is_timeout() => ("No network: sluis couldn't reach the place it looks for new versions. It looks again later.".into(), true),
        Error::ReleaseNotFound => ("The place sluis looks for new versions has none to offer yet. It looks again later.".into(), false),
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => ("A new version is out, but not yet for this system. sluis looks again later.".into(), false),
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) | Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion => {
            (format!("A new version was found, but its signature isn't sluis's, so it was thrown away and nothing changed ({error})."), false)
        }
        _ => (format!("The look for a new version failed: {error}. sluis looks again later."), false),
    }
}

/// The updater, for this copy: on Windows it stops Node before the installer ends the app; for
/// a `.deb` or `.rpm` it reads the AppImage's entry, only for its version, since the system's
/// updater is the one that downloads.
#[cfg(feature = "updater")]
fn updater(app: &AppHandle) -> tauri_plugin_updater::Result<tauri_plugin_updater::Updater> {
    use tauri_plugin_updater::UpdaterExt;
    let handle = app.clone();
    // The restart stops Node before it installs; this is in case anything else ever installs.
    let builder = app.updater_builder().on_before_exit(move || crate::stop_node(&handle));
    let builder = match app.state::<Updates>().installs {
        Ok(Installs::System) => builder.target(format!("linux-{}-appimage", std::env::consts::ARCH)),
        _ => builder,
    };
    builder.build()
}

/// The look itself, begun with begin_look: then the download, when there's something to download.
#[cfg(feature = "updater")]
async fn look(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let found = match updater(app) {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    let update = match found {
        Err(e) => {
            let (reason, offline) = in_plain_words(&e);
            eprintln!("sluis: the look for a new version failed: {e}");
            return updates.set(app, State::Failed { reason, offline });
        }
        Ok(None) => {
            updates.inner.lock().unwrap().last_look = Some(now_ms());
            updates.forget_downloads(None);
            return updates.set(app, State::UpToDate);
        }
        Ok(Some(update)) => update,
    };
    updates.inner.lock().unwrap().last_look = Some(now_ms());
    if updates.installs == Ok(Installs::System) {
        return updates.set(app, State::Available { version: update.version.clone() });
    }
    download(app, update).await;
}

/// Downloads a new version, checks its signature (the plugin does, against the public key in
/// tauri.conf.json), and keeps it until the restart. One kept already, whole, isn't downloaded
/// again.
#[cfg(feature = "updater")]
async fn download(app: &AppHandle, update: tauri_plugin_updater::Update) {
    let updates = app.state::<Updates>();
    let version = update.version.clone();
    let file = download_file(&updates.folder, &version);
    updates.forget_downloads(Some(&file));
    let kept_whole = std::fs::read(&file).is_ok_and(|bytes| update.verify(&bytes).is_ok());
    if !kept_whole {
        updates.set(app, State::Downloading { version: version.clone(), received: 0, total: None });
        let mut received = 0u64;
        let mut told = Instant::now();
        let downloaded = update
            .download(
                |chunk, total| {
                    received += chunk as u64;
                    updates.inner.lock().unwrap().state = State::Downloading { version: version.clone(), received, total };
                    if told.elapsed() >= PROGRESS_EVERY {
                        told = Instant::now();
                        updates.tell(app);
                    }
                },
                || {},
            )
            .await;
        let bytes = match downloaded {
            Ok(bytes) => bytes,
            Err(e) => {
                let (reason, offline) = in_plain_words(&e);
                eprintln!("sluis: the download of {version} failed: {e}");
                return updates.set(app, State::Failed { reason, offline });
            }
        };
        let partial = file.with_extension("part");
        let kept = std::fs::create_dir_all(&updates.folder).and_then(|_| std::fs::write(&partial, &bytes)).and_then(|_| std::fs::rename(&partial, &file));
        if let Err(e) = kept {
            let reason = format!("{version} was downloaded, but it couldn't be kept in {} ({e}). Make room there; sluis downloads it again at the next look.", updates.folder.display());
            return updates.set(app, State::Failed { reason, offline: false });
        }
    }
    updates.inner.lock().unwrap().pending = Some(update);
    updates.set(app, State::Ready { version });
}

/// The restart: checks the download once more, stops Node, puts the new version in place and
/// starts sluis again. On Windows the plugin runs the installer and ends the app itself, and the
/// installer starts the new version.
#[cfg(feature = "updater")]
fn put_in_place(app: &AppHandle, update: tauri_plugin_updater::Update) {
    let updates = app.state::<Updates>();
    let version = update.version.clone();
    let file = download_file(&updates.folder, &version);
    let bytes = match std::fs::read(&file).map_err(|e| e.to_string()).and_then(|bytes| update.verify(&bytes).map(|_| bytes).map_err(|e| e.to_string())) {
        Ok(bytes) => bytes,
        Err(e) => {
            // Nothing has stopped yet: sluis carries on as it was.
            let _ = std::fs::remove_file(&file);
            updates.inner.lock().unwrap().pending = None;
            let reason = format!("The download of {version} was gone or changed since it was checked ({e}), so nothing was put in place. sluis downloads it again at the next look.");
            return updates.set(app, State::Failed { reason, offline: false });
        }
    };
    eprintln!("sluis: stopping for the update to {version}");
    crate::stop_node(app);
    match update.install(&bytes) {
        Ok(()) => {
            let _ = std::fs::remove_file(&file);
            eprintln!("sluis: {version} is in place, starting it");
        }
        Err(e) => {
            // Node has stopped, so the window has nothing left: sluis starts again as it was, and says why then.
            eprintln!("sluis: the update to {version} couldn't be put in place: {e}");
            let reason = format!("The update to {version} couldn't be put in place ({e}). sluis is still the version it was.");
            let mode = updates.inner.lock().unwrap().mode;
            let _ = write_kept(&updates.kept, &Kept { mode, failed_install: Some(reason) });
        }
    }
    app.request_restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("sluis-updates-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn each_package_says_who_puts_a_new_version_in_place() {
        let exe = Path::new("/usr/bin/sluis");
        let appimage = Some(OsStr::new("/home/me/Apps/sluis_0.57.0_amd64.AppImage"));
        assert_eq!(how_it_installs(Some(BundleType::Deb), None, exe, false), Ok(Installs::System));
        assert_eq!(how_it_installs(Some(BundleType::Rpm), None, exe, false), Ok(Installs::System));
        assert_eq!(how_it_installs(Some(BundleType::AppImage), appimage, exe, false), Ok(Installs::App));
        assert_eq!(how_it_installs(Some(BundleType::Nsis), None, Path::new(r"C:\Users\me\AppData\Local\sluis\sluis.exe"), false), Ok(Installs::App));
        assert_eq!(how_it_installs(Some(BundleType::App), None, Path::new("/Applications/sluis.app/Contents/MacOS/sluis"), false), Ok(Installs::App));
    }

    #[test]
    fn a_copy_that_isnt_a_package_doesnt_update_itself() {
        // Built and started by hand, on Linux or Windows: the bundler marked nothing.
        assert_eq!(how_it_installs(None, None, Path::new("/home/me/sluis/target/release/sluis"), false), Err(NOT_INSTALLED));
        // On a Mac every build says App, so the folder decides.
        assert_eq!(how_it_installs(Some(BundleType::App), None, Path::new("/Users/me/sluis/target/release/sluis"), false), Err(NOT_INSTALLED));
        assert_eq!(how_it_installs(Some(BundleType::App), None, Path::new("/Users/me/sluis.app/MacOS/sluis"), false), Err(NOT_INSTALLED));
        // An AppImage unpacked has no file to replace.
        assert_eq!(how_it_installs(Some(BundleType::AppImage), None, Path::new("/home/me/squashfs-root/usr/bin/sluis"), false), Err(UNPACKED));
        assert_eq!(how_it_installs(Some(BundleType::AppImage), Some(OsStr::new("")), Path::new("/home/me/squashfs-root/usr/bin/sluis"), false), Err(UNPACKED));
        // A development build, whatever it is.
        assert_eq!(how_it_installs(Some(BundleType::Deb), None, Path::new("/usr/bin/sluis"), true), Err(DEVELOPMENT));
    }

    #[test]
    fn the_schedule_follows_the_mode() {
        let hour = 60 * 60 * 1000;
        let now = 1_800_000_000_000u64;
        let a_minute_in = Duration::from_secs(60);
        // Not during the start.
        assert!(!look_due(Mode::Automatic, Duration::from_secs(5), None, now));
        // Then once, in both modes that look by themselves.
        assert!(look_due(Mode::Automatic, a_minute_in, None, now));
        assert!(look_due(Mode::Start, a_minute_in, None, now));
        // Never by itself in the third.
        assert!(!look_due(Mode::Manual, a_minute_in, None, now));
        assert!(!look_due(Mode::Manual, Duration::from_secs(7 * 60 * 60), Some(now - 7 * hour), now));
        // After that, every 6 hours, automatically only; a look I asked for counts too.
        assert!(!look_due(Mode::Automatic, a_minute_in, Some(now - 5 * hour), now));
        assert!(look_due(Mode::Automatic, a_minute_in, Some(now - 6 * hour), now));
        assert!(!look_due(Mode::Start, Duration::from_secs(7 * 60 * 60), Some(now - 7 * hour), now));
        // A laptop that slept the night looks when it wakes, though this run's own clock stood still.
        assert!(look_due(Mode::Automatic, Duration::from_secs(40), Some(now - 9 * hour), now));
        // A clock put back a day counts as a day gone by.
        assert!(look_due(Mode::Automatic, a_minute_in, Some(now + 24 * hour), now));
    }

    #[test]
    fn the_page_gets_one_flat_object() {
        let report = Report {
            current: "0.56.0".into(),
            mode: Mode::Automatic,
            installs: Installs::App,
            last_look: Some(1_800_000_000_000),
            state: State::Downloading { version: "0.57.0".into(), received: 1024, total: Some(4096) },
        };
        assert_eq!(
            serde_json::to_value(&report).unwrap(),
            serde_json::json!({ "current": "0.56.0", "mode": "automatic", "installs": "app", "lastLook": 1_800_000_000_000u64, "state": "downloading", "version": "0.57.0", "received": 1024, "total": 4096 })
        );
        let failed = Report { state: State::Failed { reason: "No network".into(), offline: true }, ..report };
        assert_eq!(serde_json::to_value(&failed).unwrap()["offline"], true);
    }

    #[test]
    fn a_state_without_fields_is_only_its_name() {
        let report = Report { current: "0.56.0".into(), mode: Mode::Manual, installs: Installs::System, last_look: None, state: State::UpToDate };
        assert_eq!(serde_json::to_value(&report).unwrap(), serde_json::json!({ "current": "0.56.0", "mode": "manual", "installs": "system", "lastLook": null, "state": "upToDate" }));
    }

    #[test]
    fn the_mode_is_kept_whole_and_a_file_it_cant_read_means_automatic() {
        let folder = temp_folder("kept");
        let file = folder.join("updates.json");
        assert_eq!(read_kept(&file), Kept::default());
        write_kept(&file, &Kept { mode: Mode::Manual, failed_install: None }).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\n  \"mode\": \"manual\"\n}");
        assert_eq!(read_kept(&file).mode, Mode::Manual);
        assert!(!folder.join("updates.json.part").exists());
        for text in ["", "{", "{\"mode\":\"weekly\"}", "[]"] {
            std::fs::write(&file, text).unwrap();
            assert_eq!(read_kept(&file).mode, Mode::Automatic, "{text}");
        }
        // Something it doesn't know beside the mode is no reason to forget the mode.
        std::fs::write(&file, "{\"mode\":\"start\",\"later\":1}").unwrap();
        assert_eq!(read_kept(&file).mode, Mode::Start);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_failed_install_is_said_once_at_the_next_start() {
        let folder = temp_folder("failed");
        let file = folder.join("updates.json");
        let reason = "The update to 0.57.0 couldn't be put in place.";
        write_kept(&file, &Kept { mode: Mode::Start, failed_install: Some(reason.into()) }).unwrap();
        let updates = Updates::with(&folder, "0.56.0".into(), Ok(Installs::App));
        assert_eq!(updates.report().state, State::Failed { reason: reason.into(), offline: false });
        assert_eq!(updates.report().mode, Mode::Start);
        assert_eq!(read_kept(&file), Kept { mode: Mode::Start, failed_install: None });
        let next = Updates::with(&folder, "0.56.0".into(), Ok(Installs::App));
        assert_eq!(next.report().state, State::Idle);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_copy_that_doesnt_update_itself_is_off_and_never_looks() {
        let folder = temp_folder("off");
        let updates = Updates::with(&folder, "0.56.0".into(), Err(NOT_INSTALLED));
        assert_eq!(updates.report().state, State::Off { reason: NOT_INSTALLED.into() });
        assert_eq!(updates.report().installs, Installs::Not);
        assert!(!updates.begin_look());
        assert_eq!(updates.set_mode(Mode::Manual), Err(NOT_INSTALLED.into()));
        assert!(!folder.join("updates.json").exists());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn one_look_at_a_time_and_none_once_a_version_is_on_its_way() {
        let folder = temp_folder("looks");
        let updates = Updates::with(&folder, "0.56.0".into(), Ok(Installs::App));
        assert!(updates.begin_look());
        assert_eq!(updates.report().state, State::Looking);
        assert!(!updates.begin_look());
        for (state, again) in [
            (State::UpToDate, true),
            (State::Failed { reason: "No network".into(), offline: true }, true),
            (State::Available { version: "0.57.0".into() }, true),
            (State::Downloading { version: "0.57.0".into(), received: 0, total: None }, false),
            (State::Ready { version: "0.57.0".into() }, false),
            (State::Restarting { version: "0.57.0".into() }, false),
        ] {
            updates.inner.lock().unwrap().state = state.clone();
            assert_eq!(updates.begin_look(), again, "{state:?}");
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_mode_picked_is_kept_for_the_next_start() {
        let folder = temp_folder("mode");
        let updates = Updates::with(&folder, "0.56.0".into(), Ok(Installs::System));
        assert_eq!(updates.report().mode, Mode::Automatic);
        updates.set_mode(Mode::Manual).unwrap();
        assert_eq!(updates.report().mode, Mode::Manual);
        assert_eq!(Updates::with(&folder, "0.56.0".into(), Ok(Installs::System)).report().mode, Mode::Manual);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_download_of_the_version_that_runs_goes_at_the_start() {
        let folder = temp_folder("start");
        let update = folder.join("update");
        std::fs::create_dir_all(&update).unwrap();
        std::fs::write(download_file(&update, "0.57.0"), b"installed").unwrap();
        std::fs::write(download_file(&update, "0.58.0"), b"next").unwrap();
        let updates = Updates::with(&folder, "0.57.0".into(), Ok(Installs::App));
        assert!(!download_file(&update, "0.57.0").exists());
        assert!(download_file(&update, "0.58.0").exists());
        // A look that finds nothing newer throws the rest away; one that finds 0.59.0 keeps only its own.
        std::fs::write(download_file(&update, "0.59.0"), b"newest").unwrap();
        updates.forget_downloads(Some(&download_file(&update, "0.59.0")));
        assert!(!download_file(&update, "0.58.0").exists());
        assert!(download_file(&update, "0.59.0").exists());
        updates.forget_downloads(None);
        assert!(!download_file(&update, "0.59.0").exists());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_test_build_doesnt_update_itself() {
        // What Updates::new decides here, where nothing was bundled: never a look. A debug build
        // is a development build; a release one, as build.mjs runs these tests, isn't a package.
        let folder = temp_folder("new");
        let reason = if !cfg!(feature = "updater") {
            NO_UPDATER
        } else if cfg!(debug_assertions) {
            DEVELOPMENT
        } else {
            NOT_INSTALLED
        };
        assert_eq!(Updates::new(&folder, "0.56.0".into()).report().state, State::Off { reason: reason.into() });
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
