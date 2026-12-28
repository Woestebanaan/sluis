// The system's notifications (PLAN.md M27, step 8; docs/notes/notifications.md, "The system's
// own"): the backend's jobs find what to tell me, and this shows it through Tauri's notification
// plugin, on a Mac, Windows and Linux alike, while the app runs. A thread asks the backend's GET
// /api/notifications with this run's key and waits there until one comes, a long poll
// (apps/desktop/src/notifications.ts), and shows each with where a click goes. A click brings the
// window forward and hands the page a `sluis:open` event, which opens the item or the drafts
// (apps/web/src/lib/shell-open.ts).
//
// A notification only reads and points into the app (CLAUDE.md, hard rule 1): it has no buttons,
// and it carries no token. The page can't show one: capabilities/default.json grants it none of
// the plugin's commands, only the yes or no the plugin's own script in the page asks for.

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

/// How long a question waits for its answer: longer than the backend waits for a notification
/// (25 s) before it answers with none.
const ASK_TIMEOUT: Duration = Duration::from_secs(40);
/// Between questions that failed: while Node stops for a reset, or once it has ended.
const RETRY_AFTER: Duration = Duration::from_secs(2);
/// The key `extra` keeps where a click goes under, in the notification itself.
const OPEN: &str = "open";

/// Where a click goes, as the backend says it (core's notificationTargetSchema).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "to", rename_all = "lowercase")]
pub(crate) enum Target {
    Item { id: String },
    Drafts,
    App,
    /// A terminal of M31 that rang or ended, by its id: the page opens it on its Terminals page.
    Terminal { id: String },
}

/// One notification to show (core's ShellNotification).
#[derive(Debug, PartialEq, Deserialize)]
struct Shown {
    title: String,
    body: String,
    open: Target,
}

#[derive(Deserialize)]
struct Answer {
    notifications: Vec<serde_json::Value>,
    next: u64,
}

/// The notifications in the backend's answer and the number to ask after next. One that can't
/// be read, or names an item no id is that long, or a terminal by what isn't its id, is left out;
/// the rest still show.
fn answer_of(body: &[u8]) -> Result<(Vec<Shown>, u64), String> {
    let answer: Answer = serde_json::from_slice(body).map_err(|e| format!("its answer isn't in the shape the shell reads: {e}"))?;
    let shown = answer
        .notifications
        .into_iter()
        .filter_map(|value| serde_json::from_value::<Shown>(value).ok())
        .filter(|shown| !matches!(&shown.open, Target::Item { id } if id.is_empty() || id.chars().count() > 200))
        .filter(|shown| !matches!(&shown.open, Target::Terminal { id } if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())))
        .collect();
    Ok((shown, answer.next))
}

/// The body of a whole HTTP/1.1 answer whose status is 200: as long as its Content-Length says,
/// or its chunks put together, or everything up to the end when it says neither.
fn body_of(raw: &[u8]) -> Result<Vec<u8>, String> {
    let split = raw.windows(4).position(|four| four == b"\r\n\r\n").ok_or("its answer has no end to its headers")?;
    let head = std::str::from_utf8(&raw[..split]).map_err(|_| "its answer's headers aren't text")?;
    let body = &raw[split + 4..];
    let mut lines = head.split("\r\n");
    let status = lines.next().and_then(|line| line.split(' ').nth(1)).and_then(|code| code.parse::<u16>().ok()).ok_or("its answer has no status")?;
    if status != 200 {
        return Err(format!("it answered {status}"));
    }
    let header = |name: &str| {
        lines.clone().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.trim().eq_ignore_ascii_case(name).then(|| value.trim().to_string())
        })
    };
    if header("transfer-encoding").is_some_and(|value| value.eq_ignore_ascii_case("chunked")) {
        return dechunk(body);
    }
    match header("content-length") {
        Some(length) => {
            let length: usize = length.parse().map_err(|_| "its answer's length isn't a number")?;
            body.get(..length).map(<[u8]>::to_vec).ok_or_else(|| "its answer was cut short".to_string())
        }
        None => Ok(body.to_vec()),
    }
}

/// A chunked body put together: each chunk's size in hex on a line of its own, then the chunk.
fn dechunk(mut rest: &[u8]) -> Result<Vec<u8>, String> {
    let mut whole = Vec::new();
    loop {
        let end = rest.windows(2).position(|two| two == b"\r\n").ok_or("a chunk of its answer has no size")?;
        let size = std::str::from_utf8(&rest[..end]).ok().and_then(|line| usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).ok()).ok_or("a chunk of its answer has no size")?;
        rest = &rest[end + 2..];
        if size == 0 {
            return Ok(whole);
        }
        whole.extend_from_slice(rest.get(..size).ok_or("its answer was cut short")?);
        rest = rest.get(size + 2..).ok_or("its answer was cut short")?;
    }
}

/// A GET on the backend's port that carries this run's key, as the window's own requests do.
fn ask(path: &str, key: &str) -> Result<Vec<u8>, String> {
    let mut stream = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], crate::PORT)), Duration::from_secs(2)).map_err(|e| format!("it doesn't answer: {e}"))?;
    stream.set_read_timeout(Some(ASK_TIMEOUT)).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).map_err(|e| e.to_string())?;
    let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nCookie: sluis_key={key}\r\nAccept: application/json\r\nConnection: close\r\n\r\n", crate::PORT);
    stream.write_all(request.as_bytes()).map_err(|e| format!("the question didn't go out: {e}"))?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|e| format!("its answer didn't come: {e}"))?;
    body_of(&raw)
}

/// Asks the backend for notifications as long as the app runs, and shows each one. Started once
/// the window is open: by then this app's own Node answers. A failure is said once, not every two
/// seconds: after a reset or a crash the questions fail until Node answers again, or for good.
pub(crate) fn keep_showing(app: AppHandle, key: String) {
    std::thread::spawn(move || {
        let mut after = 0;
        let mut failing: Option<String> = None;
        loop {
            match ask(&format!("/api/notifications?after={after}"), &key).and_then(|body| answer_of(&body)) {
                Ok((shown, next)) => {
                    if failing.take().is_some() {
                        eprintln!("sluis: the backend answers about notifications again");
                    }
                    for notification in shown {
                        show(&app, notification);
                    }
                    after = next;
                }
                Err(e) => {
                    if failing.as_deref() != Some(e.as_str()) {
                        eprintln!("sluis: no notifications for now: {e}");
                        failing = Some(e);
                    }
                    std::thread::sleep(RETRY_AFTER);
                }
            }
        }
    });
}

fn show(app: &AppHandle, notification: Shown) {
    let shown = app.notification().builder().title(notification.title).body(notification.body).extra(OPEN, &notification.open).show();
    if let Err(e) = shown {
        eprintln!("sluis: a notification didn't show: {e}");
    }
}

/// A notification of the shell's own, which a click only brings the window forward for: a
/// download that's saved (downloads.rs).
pub(crate) fn tell(app: &AppHandle, title: &str, body: &str) {
    show(app, Shown { title: title.to_string(), body: body.to_string(), open: Target::App });
}

/// What the page is handed for a click: a `sluis:open` event with where to go. Nothing for the app
/// itself, which only comes forward.
pub(crate) fn open_script(target: &Target) -> Option<String> {
    if *target == Target::App {
        return None;
    }
    let detail = serde_json::to_string(target).ok()?;
    Some(format!("window.dispatchEvent(new CustomEvent('sluis:open', {{ detail: {detail} }}));"))
}

/// A click on one of sluis's notifications: the window comes forward and opens what it's about.
/// One that doesn't say where only brings the window forward. Its buttons, if a system shows any,
/// are never sluis's: it adds none.
pub(crate) fn on_click(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" {
            return;
        }
        let target = performed
            .notification()
            .and_then(|notification| notification.extra().get(OPEN).cloned())
            .and_then(|value| serde_json::from_value::<Target>(value).ok())
            .unwrap_or(Target::App);
        let Some(window) = handle.get_webview_window("main") else { return };
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(script) = open_script(&target) {
            let _ = window.eval(script);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_body_by_its_length_and_by_its_chunks() {
        let with_length = b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nContent-Length: 7\r\nconnection: close\r\n\r\n{\"a\":1}";
        assert_eq!(body_of(with_length).unwrap(), b"{\"a\":1}");
        // What the length says, even if more came.
        assert_eq!(body_of(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}junk").unwrap(), b"{}");
        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3;x=y\r\n:1}\r\n0\r\n\r\n";
        assert_eq!(body_of(chunked).unwrap(), b"{\"a\":1}");
        assert_eq!(body_of(b"HTTP/1.1 200 OK\r\n\r\n{}").unwrap(), b"{}");
    }

    #[test]
    fn says_what_went_wrong_with_an_answer() {
        assert_eq!(body_of(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 2\r\n\r\n{}").unwrap_err(), "it answered 401");
        assert!(body_of(b"HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\n{}").unwrap_err().contains("cut short"));
        assert!(body_of(b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\nzz\r\n").unwrap_err().contains("no size"));
        assert!(body_of(b"HTTP/1.1 200 OK\r\ncontent-le").unwrap_err().contains("no end"));
        assert!(body_of(b"garbage\r\n\r\n").unwrap_err().contains("no status"));
    }

    #[test]
    fn reads_the_notifications_and_leaves_out_what_it_cant() {
        let body = br#"{"notifications":[
            {"seq":4,"title":"Priya Shah assigned you #7","body":"Show the delivery date","open":{"to":"item","id":"ado:azureDevOps/7"}},
            {"seq":5,"title":"The agent drafted 2 changes","body":"","open":{"to":"drafts"}},
            {"seq":6,"title":"Syncing keeps failing","body":"","open":{"to":"app"}},
            {"seq":7,"title":"Elsewhere","body":"","open":{"to":"https://example.com"}},
            {"seq":8,"title":"No id","body":"","open":{"to":"item","id":""}},
            {"seq":9,"title":"Too long","body":"","open":{"to":"item","id":"__LONG__"}},
            {"seq":10,"body":"no title","open":{"to":"app"}}
        ],"next":10}"#;
        let body = String::from_utf8(body.to_vec()).unwrap().replace("__LONG__", &"x".repeat(201));
        let (shown, next) = answer_of(body.as_bytes()).unwrap();
        assert_eq!(next, 10);
        assert_eq!(
            shown,
            vec![
                Shown { title: "Priya Shah assigned you #7".into(), body: "Show the delivery date".into(), open: Target::Item { id: "ado:azureDevOps/7".into() } },
                Shown { title: "The agent drafted 2 changes".into(), body: String::new(), open: Target::Drafts },
                Shown { title: "Syncing keeps failing".into(), body: String::new(), open: Target::App },
            ]
        );
        assert!(answer_of(b"{\"error\":\"no\"}").is_err());
    }

    #[test]
    fn hands_the_page_where_a_click_goes_and_nothing_else() {
        assert_eq!(open_script(&Target::Item { id: "jira:jira/SHOP-14".into() }).unwrap(), r#"window.dispatchEvent(new CustomEvent('sluis:open', { detail: {"to":"item","id":"jira:jira/SHOP-14"} }));"#);
        assert_eq!(open_script(&Target::Drafts).unwrap(), r#"window.dispatchEvent(new CustomEvent('sluis:open', { detail: {"to":"drafts"} }));"#);
        assert_eq!(open_script(&Target::App), None);
        assert_eq!(open_script(&Target::Terminal { id: "ab12cd34ef".into() }).unwrap(), r#"window.dispatchEvent(new CustomEvent('sluis:open', { detail: {"to":"terminal","id":"ab12cd34ef"} }));"#);
        // An id is a JSON string in the script, whatever it holds: it can't end the string or the call.
        let script = open_script(&Target::Item { id: "x\"}));alert(1);//</script>".into() }).unwrap();
        assert!(script.contains(r#""id":"x\"}));alert(1);//</script>""#));
    }

    #[test]
    fn keeps_where_a_click_goes_the_way_the_plugin_hands_it_back() {
        let open = serde_json::to_value(Target::Item { id: "ado:azureDevOps/7".into() }).unwrap();
        assert_eq!(open, serde_json::json!({ "to": "item", "id": "ado:azureDevOps/7" }));
        assert_eq!(serde_json::from_value::<Target>(open).unwrap(), Target::Item { id: "ado:azureDevOps/7".into() });
    }
}
