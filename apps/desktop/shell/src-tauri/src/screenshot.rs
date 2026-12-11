//! The bug report's screenshot (PLAN.md section 15, "Reporting a bug"; the page's side is
//! apps/web/src/lib/screenshot.ts): what the window's web view shows, pixel for pixel, as a PNG.
//! The web view takes it itself: WebKit's snapshot on a Mac, WebView2's CapturePreview on
//! Windows, WebKitGTK's snapshot on Linux. Nothing records the screen, so the system asks no
//! permission, and the image goes only to the page that asked, which keeps it until I copy it.
//! On a Mac the window's three buttons are the system's, over the web view, and aren't in it.

use std::sync::mpsc;
use std::time::Duration;
use tauri::ipc::Response;
use tauri::webview::PlatformWebview;
use tauri::WebviewWindow;

/// What the web view hands back: the PNG's bytes, or why there are none.
type Taken = Result<Vec<u8>, String>;

/// A snapshot takes a fraction of a second; this only stops a page waiting forever.
const WAIT: Duration = Duration::from_secs(15);

/// The window's web view as it shows now, as a PNG. The page gets the bytes as an ArrayBuffer.
#[tauri::command]
pub async fn screenshot(window: WebviewWindow) -> Result<Response, String> {
    let (send, receive) = mpsc::channel::<Taken>();
    // The web view is reached on the window's own thread; it answers on that thread too, later.
    window.with_webview(move |webview| take(webview, send)).map_err(|e| format!("The window didn't let the screenshot start: {e}"))?;
    let answer = tauri::async_runtime::spawn_blocking(move || receive.recv_timeout(WAIT))
        .await
        .map_err(|e| format!("The screenshot stopped halfway: {e}"))?;
    let png = answer.map_err(|_| format!("The window didn't draw the screenshot in {} seconds.", WAIT.as_secs()))??;
    Ok(Response::new(png))
}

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

/// The snapshot as a PNG, at the screen's own pixels: the image's TIFF, read back as a bitmap
/// and written as a PNG by AppKit.
#[cfg(target_os = "macos")]
fn mac_png(image: Option<&objc2_app_kit::NSImage>, error: Option<&objc2_foundation::NSError>) -> Taken {
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
    use objc2_foundation::NSDictionary;

    let Some(image) = image else {
        return Err(match error {
            Some(error) => format!("WebKit didn't take the screenshot: {}", error.localizedDescription()),
            None => "WebKit didn't take the screenshot, and didn't say why.".into(),
        });
    };
    let tiff = image.TIFFRepresentation().ok_or("The screenshot couldn't be read as an image.")?;
    let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("The screenshot couldn't be read as a bitmap.")?;
    // SAFETY: an empty dictionary is a valid set of properties for every file type.
    let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) };
    Ok(png.ok_or("The screenshot couldn't be written as a PNG.")?.to_vec())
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
