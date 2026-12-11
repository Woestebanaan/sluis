//! The bug report's screenshot (PLAN.md section 15, "Reporting a bug"; the page's side is
//! apps/web/src/lib/screenshot.ts): the window as I see it, as a PNG. On a Mac it is the window
//! as the system shows it, the way ⌘⇧4 takes it: ScreenCaptureKit's capture of this app's own
//! window (macOS 14.4), window buttons and all, and with whatever moved the page on screen
//! without the page knowing, like a sideways scroll that WebKit's own snapshot draws back in
//! place. Where that can't be (an older macOS), and on Windows and Linux, the web view takes it
//! itself: WebKit's snapshot, WebView2's CapturePreview, WebKitGTK's snapshot. None records the
//! screen, so the system asks no permission, and the image goes only to the page that asked,
//! which keeps it until I copy it.

use std::sync::mpsc;
use std::time::Duration;
use tauri::ipc::Response;
use tauri::webview::PlatformWebview;
use tauri::WebviewWindow;

/// What the web view or the system hands back: the PNG's bytes, or why there are none.
type Taken = Result<Vec<u8>, String>;

/// A screenshot takes a fraction of a second; this only stops a page waiting forever.
const WAIT: Duration = Duration::from_secs(15);

/// The window as it shows now, as a PNG. The page gets the bytes as an ArrayBuffer.
#[tauri::command]
pub async fn screenshot(window: WebviewWindow) -> Result<Response, String> {
    #[cfg(target_os = "macos")]
    match ask(&window, take_window).await {
        Ok(png) => return Ok(Response::new(png)),
        Err(problem) => eprintln!("sluis: the window's own capture didn't work, so WebKit takes the screenshot: {problem}"),
    }
    ask(&window, take).await.map(Response::new)
}

/// Runs `take` on the window's own thread, where the web view is reached, and waits for its
/// answer, which comes later, from another thread.
async fn ask(window: &WebviewWindow, take: fn(PlatformWebview, mpsc::Sender<Taken>)) -> Taken {
    let (send, receive) = mpsc::channel::<Taken>();
    window.with_webview(move |webview| take(webview, send)).map_err(|e| format!("The window didn't let the screenshot start: {e}"))?;
    let answer = tauri::async_runtime::spawn_blocking(move || receive.recv_timeout(WAIT))
        .await
        .map_err(|e| format!("The screenshot stopped halfway: {e}"))?;
    answer.map_err(|_| format!("The screenshot didn't come in {} seconds.", WAIT.as_secs()))?
}

/// The window as the system shows it: ScreenCaptureKit's capture of one of this app's own
/// windows, which macOS 14.4 allows without the screen recording permission. Without its shadow
/// or the pointer, at the screen's own pixels.
#[cfg(target_os = "macos")]
fn take_window(webview: PlatformWebview, send: mpsc::Sender<Taken>) {
    use block2::RcBlock;
    use objc2_app_kit::NSWindow;
    use objc2_core_graphics::CGImage;
    use objc2_foundation::NSError;
    use objc2_screen_capture_kit::{SCScreenshotManager, SCShareableContent};

    if !mac_can_capture_own_window() {
        let _ = send.send(Err("this macOS can't capture an app's own window without asking (14.4 can).".into()));
        return;
    }
    // SAFETY: on a Mac, Tauri's ns_window() is the window's NSWindow, which lives as long as the
    // window, and with_webview runs this on the window's thread.
    let number = unsafe { (*webview.ns_window().cast::<NSWindow>()).windowNumber() };
    let found = RcBlock::new(move |content: *mut SCShareableContent, error: *mut NSError| {
        // SAFETY: ScreenCaptureKit hands this app's windows or an error, each alive while this runs.
        match unsafe { mac_window_filter(content.as_ref(), error.as_ref(), number) } {
            Err(problem) => {
                let _ = send.send(Err(problem));
            }
            Ok((filter, configuration)) => {
                let answer = send.clone();
                let taken = RcBlock::new(move |image: *mut CGImage, error: *mut NSError| {
                    // SAFETY: an image or an error, each alive while this runs.
                    let _ = answer.send(unsafe { mac_cg_png(image.as_ref(), error.as_ref()) });
                });
                // SAFETY: the filter, the configuration and the block are retained until it answers.
                unsafe { SCScreenshotManager::captureImageWithFilter_configuration_completionHandler(&filter, &configuration, Some(&taken)) };
            }
        }
    });
    // SAFETY: the block is retained by ScreenCaptureKit until it has answered, once.
    unsafe { SCShareableContent::getCurrentProcessShareableContentWithCompletionHandler(&found) };
}

/// Whether this macOS lets an app capture its own windows without asking: 14.4 does. The method
/// is the class's own, so it's the metaclass that answers for it; the class answers for its
/// instances, and said no on every macOS, so this capture never ran (2026-12-11).
#[cfg(target_os = "macos")]
fn mac_can_capture_own_window() -> bool {
    use objc2::{sel, ClassType};
    objc2_screen_capture_kit::SCShareableContent::class().metaclass().responds_to(sel!(getCurrentProcessShareableContentWithCompletionHandler:))
}

/// What to capture: the window with this number, alone, at the screen's own pixels.
#[cfg(target_os = "macos")]
type MacCapture = (objc2::rc::Retained<objc2_screen_capture_kit::SCContentFilter>, objc2::rc::Retained<objc2_screen_capture_kit::SCStreamConfiguration>);

#[cfg(target_os = "macos")]
unsafe fn mac_window_filter(content: Option<&objc2_screen_capture_kit::SCShareableContent>, error: Option<&objc2_foundation::NSError>, number: isize) -> Result<MacCapture, String> {
    use objc2::AllocAnyThread;
    use objc2_screen_capture_kit::{SCContentFilter, SCStreamConfiguration};

    let Some(content) = content else {
        return Err(match error {
            Some(error) => format!("macOS didn't list the window: {}", error.localizedDescription()),
            None => "macOS didn't list the window, and didn't say why.".into(),
        });
    };
    let window = content.windows().iter().find(|window| window.windowID() as isize == number).ok_or("macOS didn't list sluis's window among its own.")?;
    let filter = SCContentFilter::initWithDesktopIndependentWindow(SCContentFilter::alloc(), &window);
    let configuration = SCStreamConfiguration::new();
    let (frame, scale) = (filter.contentRect(), f64::from(filter.pointPixelScale()));
    configuration.setWidth((frame.size.width * scale).round() as usize);
    configuration.setHeight((frame.size.height * scale).round() as usize);
    configuration.setShowsCursor(false);
    configuration.setIgnoreShadowsSingleWindow(true);
    Ok((filter, configuration))
}

/// A captured window as a PNG, written by AppKit.
#[cfg(target_os = "macos")]
unsafe fn mac_cg_png(image: Option<&objc2_core_graphics::CGImage>, error: Option<&objc2_foundation::NSError>) -> Taken {
    use objc2::AllocAnyThread;
    use objc2_app_kit::NSBitmapImageRep;

    let Some(image) = image else {
        return Err(match error {
            Some(error) => format!("macOS didn't capture the window: {}", error.localizedDescription()),
            None => "macOS didn't capture the window, and didn't say why.".into(),
        });
    };
    mac_bitmap_png(&NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image))
}

/// A bitmap written as a PNG by AppKit.
#[cfg(target_os = "macos")]
fn mac_bitmap_png(bitmap: &objc2_app_kit::NSBitmapImageRep) -> Taken {
    use objc2_app_kit::NSBitmapImageFileType;
    use objc2_foundation::NSDictionary;

    // SAFETY: an empty dictionary is a valid set of properties for every file type.
    let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) };
    Ok(png.ok_or("The screenshot couldn't be written as a PNG.")?.to_vec())
}

/// WebKit's own snapshot of the window's web view, where the window's own capture can't be: what
/// the page draws, without the window's buttons, which are the system's.
#[cfg(target_os = "macos")]
fn take(webview: PlatformWebview, send: mpsc::Sender<Taken>) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSImage;
    use objc2_foundation::NSError;
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let Some(main_thread) = MainThreadMarker::new() else {
        let _ = send.send(Err("The screenshot was asked for off the window's thread.".into()));
        return;
    };
    // SAFETY: on a Mac, Tauri's inner() is the window's WKWebView, which lives as long as the
    // window, and with_webview runs this on the window's thread.
    let view: &WKWebView = unsafe { &*webview.inner().cast::<WKWebView>() };
    // SAFETY: made on the main thread, as WebKit's classes ask.
    let configuration = unsafe { WKSnapshotConfiguration::new(main_thread) };
    // After what the page changed last has been drawn: a tooltip it just hid isn't in it.
    unsafe { configuration.setAfterScreenUpdates(true) };
    let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        // SAFETY: WebKit hands an image or an error, each alive while this runs.
        let _ = send.send(unsafe { mac_png(image.as_ref(), error.as_ref()) });
    });
    // SAFETY: the configuration and the block are retained by WebKit for as long as it needs them.
    unsafe { view.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &done) };
}

/// WebKit's snapshot as a PNG, at the screen's own pixels: the image's TIFF, read back as a
/// bitmap and written as a PNG by AppKit.
#[cfg(target_os = "macos")]
unsafe fn mac_png(image: Option<&objc2_app_kit::NSImage>, error: Option<&objc2_foundation::NSError>) -> Taken {
    use objc2_app_kit::NSBitmapImageRep;

    let Some(image) = image else {
        return Err(match error {
            Some(error) => format!("WebKit didn't take the screenshot: {}", error.localizedDescription()),
            None => "WebKit didn't take the screenshot, and didn't say why.".into(),
        });
    };
    let tiff = image.TIFFRepresentation().ok_or("The screenshot couldn't be read as an image.")?;
    let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("The screenshot couldn't be read as a bitmap.")?;
    mac_bitmap_png(&bitmap)
}

#[cfg(windows)]
fn take(webview: PlatformWebview, send: mpsc::Sender<Taken>) {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::UI::Shell::SHCreateMemStream;

    let started = (|| -> Result<(), String> {
        // SAFETY: the controller is the window's own, alive with it; this runs on its thread.
        let core = unsafe { webview.controller().CoreWebView2() }.map_err(|e| format!("WebView2 didn't answer: {e}"))?;
        // SAFETY: an empty stream in memory, which WebView2 writes the PNG into.
        let stream = unsafe { SHCreateMemStream(None) }.ok_or("Windows didn't make a stream for the screenshot.")?;
        let written = stream.clone();
        let answer = send.clone();
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            let _ = answer.send(match result {
                Ok(()) => windows_bytes(&written),
                Err(e) => Err(format!("WebView2 didn't take the screenshot: {e}")),
            });
            Ok(())
        }));
        // SAFETY: the stream and the handler are kept by WebView2 until it calls the handler.
        unsafe { core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler) }.map_err(|e| format!("WebView2 didn't start the screenshot: {e}"))
    })();
    if let Err(problem) = started {
        let _ = send.send(Err(problem));
    }
}

/// Everything WebView2 wrote into the stream, from its start.
#[cfg(windows)]
fn windows_bytes(stream: &windows::Win32::System::Com::IStream) -> Taken {
    use windows::Win32::System::Com::STREAM_SEEK_SET;

    // SAFETY: the stream is ours and in memory; each read stays within `chunk`.
    unsafe {
        stream.Seek(0, STREAM_SEEK_SET, None).map_err(|e| format!("The screenshot couldn't be read back: {e}"))?;
        let mut png = Vec::new();
        let mut chunk = vec![0u8; 256 * 1024];
        loop {
            let mut read = 0u32;
            stream.Read(chunk.as_mut_ptr().cast(), chunk.len() as u32, Some(&mut read)).ok().map_err(|e| format!("The screenshot couldn't be read back: {e}"))?;
            if read == 0 {
                break;
            }
            png.extend_from_slice(&chunk[..read as usize]);
        }
        Ok(png)
    }
}

#[cfg(target_os = "linux")]
fn take(webview: PlatformWebview, send: mpsc::Sender<Taken>) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};

    webview.inner().snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&webkit2gtk::gio::Cancellable>, move |result| {
        let _ = send.send(match result {
            Ok(surface) => linux_png(surface),
            Err(e) => Err(format!("WebKitGTK didn't take the screenshot: {e}")),
        });
    });
}

/// The snapshot's cairo surface, written as a PNG by cairo.
#[cfg(target_os = "linux")]
fn linux_png(surface: cairo::Surface) -> Taken {
    let image = cairo::ImageSurface::try_from(surface).map_err(|_| "The screenshot isn't an image cairo can write.".to_string())?;
    let mut png = Vec::new();
    image.write_to_png(&mut png).map_err(|e| format!("The screenshot couldn't be written as a PNG: {e}"))?;
    Ok(png)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    /// A Mac from 14.4 on captures the window itself, and an older one says it can't. The check
    /// once asked the wrong thing and said no everywhere, which nothing showed: WebKit's
    /// snapshot took over, without the window buttons or a page that moved.
    #[test]
    fn a_mac_from_14_4_captures_its_own_window() {
        let answer = std::process::Command::new("sw_vers").arg("-productVersion").output().expect("sw_vers is on every Mac");
        let version = String::from_utf8_lossy(&answer.stdout).trim().to_string();
        let mut parts = version.split('.').map(|part| part.parse::<u32>().unwrap_or(0));
        let at_least_14_4 = (parts.next().unwrap_or(0), parts.next().unwrap_or(0)) >= (14, 4);
        assert_eq!(super::mac_can_capture_own_window(), at_least_14_4, "macOS {version}");
    }
}
