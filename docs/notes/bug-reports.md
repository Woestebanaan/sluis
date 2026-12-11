# Bug reports: GitHub's new-issue form, and the screenshot

What Report a bug (`apps/web/src/components/bug-report.tsx`, `lib/bug-report.ts`,
`lib/screenshot.ts`, `components/screenshot-editor.tsx`; the shell's `screenshot.rs`; `PLAN.md`
section 15, "Reporting a bug") leans on, checked on 2026-12-11.

## The new-issue form from an address

Source: GitHub's docs, "Creating an issue from a URL query",
<https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query>.

- The form takes `title`, `body`, `labels`, `milestone`, `assignees`, `projects` and `template`
  as query parameters on `https://github.com/<owner>/<repo>/issues/new`.
- **A parameter needs the permission its action needs, or the page is a 404.** The docs: "You
  must have the proper permissions for any action to use the equivalent query parameter" (adding
  a label for `labels`), and "if you don't have the proper permissions, the URL will return a
  `404 Not Found` error page". So the report sends only `title` and `body`, which anyone signed
  in may fill. A `labels=bug` would work for the repository's owner and break the form for
  everyone else.
- **Too long an address is a 414**, "If you create a URL that exceeds the server limit, the URL
  will return a `414 URI Too Long` error page". The docs give no number. The report keeps its
  address under 7,500 characters (`LONGEST_ADDRESS`), cutting the body's end and saying so in
  it; the dialog then stays open and says to paste the rest from Copy report.
- Nothing in the address can attach an image. The screenshot goes on the clipboard when the form
  opens, and the body says where to paste it, in an HTML comment GitHub doesn't show.

## Putting the screenshot in the issue without pasting it

Asked on 2026-12-11. Not for whoever reports, so the report keeps the clipboard.

- An image in an issue is a link to a file GitHub keeps, and the only documented ways to put one
  there are the web form's own upload and, since 2026-09-01, GitHub's CLI: `gh issue create
  --attach PATH#ALT-TEXT` (gh 2.99.0; PNG, JPEG, GIF and video, 10 MB for an image). Changelog:
  <https://github.blog/changelog/2026-09-01-github-cli-media-in-issues-pull-requests-and-comments>;
  docs: <https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli>.
- **That needs push access to the repository.** The changelog: "Write access to the repository you
  are attaching to is required for image uploading"; the docs: "You need push access to the
  repository to attach files." Anyone else who reports a bug in sluis has none.
- Neither names a REST or GraphQL endpoint for it: what gh calls isn't a documented API for other
  programs, and a search found none (only third-party tools, which upload a release asset or use
  the web's session).
- So it would take, for sluis's owner alone: sluis holding a GitHub token of its own and creating
  the issue itself, through an upload that isn't documented, or running a signed-in `gh`, which the
  Mac App Store's sandbox doesn't let it start. Either way sluis would write to GitHub itself, where
  now it sends nothing. The rest would still paste.
- A `data:` image in the body isn't one: GitHub doesn't show those, and it wouldn't fit in the
  address.

## The screenshot in the app's window: the web view's own

Since 0.58.0's drawing wasn't what I saw ("The screenshot is not a 1:1 copy of what I see"), the
app's window asks its shell, which asks the web view for a snapshot of what it shows
(`apps/desktop/shell/src-tauri/src/screenshot.rs`, the command `screenshot`). Each system's web
view has one, and none records the screen, so the system asks no permission:

- **Mac, the window itself, first**: ScreenCaptureKit. `SCShareableContent`'s
  `getCurrentProcessShareableContentWithCompletionHandler:` lists this app's own windows (macOS
  14.4; the shell asks first whether the class answers it, and an older macOS goes on to WebKit's;
  it's a class method, so in objc2 that's `class().metaclass().responds_to(…)`: `responds_to` on
  the class itself is `class_respondsToSelector`, which asks about instances, said no on macOS
  27.2.1, and kept the capture from ever running, until 2026-12-11's fix; `replayd`'s log, `log
  show --predicate 'process == "replayd"'`, shows a capture's client PID and `TCC Allow`, and
  showed no sluis among them),
  `SCContentFilter`'s `initWithDesktopIndependentWindow:` takes the one whose `windowID` is the
  NSWindow's `windowNumber`, and `SCScreenshotManager`'s
  `captureImageWithFilter:configuration:completionHandler:` (macOS 14) captures it at
  `contentRect` × `pointPixelScale`, without its shadow or the pointer, as a `CGImage` made a PNG
  by an `NSBitmapImageRep`. <https://developer.apple.com/documentation/screencapturekit/scshareablecontent/getcurrentprocessshareablecontent(completionhandler:)>.
  The crate is `objc2-screen-capture-kit` 0.3.2 (Zlib OR Apache-2.0 OR MIT), the one Cargo.lock
  gained; ScreenCaptureKit is in macOS from 12.3, and the bundled Node needs 13.5 already.
  - **Why**: on 2026-12-11 the window showed the page slid sideways, an empty strip on its right,
    with the report's dialog (fixed in place) still in the middle; ⌘⇧4 showed that, and WebKit's
    snapshot showed the page where it belongs. WebKit's snapshot paints the page again from its
    layout; whatever moved it was between the page and the screen. A capture of the window is
    what the system composes, as ⌘⇧4's.
  - **The permission: none is asked** (seen 2026-12-11 on macOS 27.2.1, with the cask's build:
    no request came up, and the screenshot had the window's three buttons). `replayd`'s log for
    sluis's capture shows the connection, `hasEntitlementToSkipTCC`, `captureScreenshot` and
    `complete` within 6 ms, and no TCC request at all; another app's capture of the whole screen
    the same day went through `tcc_send_request_authorization` and `TCC Allow`. What was known
    before:
    Apple's pages for `SCShareableContent` and
    `getCurrentProcessShareableContent` say nothing about it. WWDC 2019 said "Apps can freely
    record the contents of their own windows"; in a forum thread on macOS 27 another of
    `SCShareableContent`'s methods (`excludingDesktopWindows`) brought up the Screen Recording
    request, and Apple's answer named that request and the picker as the two ways to consent
    (<https://developer.apple.com/forums/thread/849969>). Whether listing the app's own windows
    asks too was to be seen on a Mac, and it doesn't.
- **Mac, WKWebView, where the window's can't be**: `takeSnapshotWithConfiguration:completionHandler:`, with
  `afterScreenUpdates` on, so what the page just changed (the tooltip hidden) is drawn first.
  <https://developer.apple.com/documentation/webkit/wkwebview/takesnapshot(with:completionhandler:)>.
  It hands an `NSImage`, made a PNG through its TIFF and an `NSBitmapImageRep`. The window's three
  buttons are the system's, over the web view, and aren't in it.
- **Windows, WebView2**: `ICoreWebView2::CapturePreview` with
  `COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG`, into a stream in memory (`SHCreateMemStream`).
  <https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2#capturepreview>.
- **Linux, WebKitGTK**: `webkit_web_view_get_snapshot` of the visible region, a cairo surface
  written as a PNG by cairo.
  <https://webkitgtk.org/reference/webkit2gtk/stable/method.WebView.get_snapshot.html>.

The PNG goes back only to the page that asked, as bytes (Tauri's `ipc::Response`, an
`ArrayBuffer` in the page): <https://docs.rs/tauri/2.12.7/tauri/ipc/struct.Response.html>. Apart
from ScreenCaptureKit's, the crates are the ones wry already uses at the same versions (objc2's,
webview2-com and windows, webkit2gtk and cairo-rs).

Checked on 2026-12-11: the Mac's code builds and passes clippy with the shell; Windows' and Linux's
were compiled on the Mac, on their own with the same crates, for x86_64-pc-windows-msvc and
x86_64-unknown-linux-gnu (the shell's own build needs Windows' resource compiler and the system's
GTK, which the CI builds have). Not seen yet: an image from each, in its window.

## The screenshot in a browser: the page draws itself

In a browser, which has no shell, or when the shell's fails, the page draws itself with
modern-screenshot 4.7.0 (MIT, no dependencies): it clones the page with each element's computed
style into an SVG `foreignObject` and draws that on a canvas, and the dialog says it isn't quite
the same pixels. Open dialogs and Radix's popups are left out by `filter`. Two options it needs,
both found on 2026-12-11 before 0.58.0 went out, with a list scrolled before the dialog opened:

- **`features: { restoreScrollPosition: true }`.** It's off by default (`isEnable` in its
  `index.mjs`), and without it every scrolled list, column and panel is drawn from its top. On, the
  scroll becomes a transform on the clone's children. What that can't redo: a header that sticks
  to the top of a scrolled list (`position: sticky`) scrolls away with the rows in the image. The
  rows are where they were.
- **`style: { margin: "0" }`** on the body: drawn on its own in the SVG, it gets the browser's
  own 8-pixel margin back, which pushed the page 8 pixels right and down, a dark band at the top
  and left, and cut its right and bottom edges.

What it can't show is what the page doesn't hold as elements, like a scroll bar the system draws,
nor the page itself scrolled: with the whole page scrolled 400 pixels sideways (a square at its
left edge, out of sight), the drawing still started at its left edge, square and all (Chromium,
2026-12-11). The web view's own snapshot is what the window shows, scroll and all, which is why
the app's window doesn't use the drawing.

Seen in Chromium and in WebKit (Playwright's builds, Safari's engine): the image is the window's
size times `devicePixelRatio` (2560 × 1600 for 1280 × 800 at 2×), matches the page in the light
and the dark theme, scrolled as it was, in about 0.8 seconds; and Copy screenshot put it on the
clipboard in both.

## Hide and Mark

The boxes are burnt into the PNG on a canvas when it's copied (`withBoxes`): the screenshot drawn
whole, then every Hide filled with opaque black, then every Mark's frame. The pixels under a Hide
are replaced in what's copied, not covered by a layer that could be lifted. A screenshot from the
web view or from the page, and a canvas it's drawn on, are the page's own (a `blob:` address), so
the canvas isn't tainted and can be read back. Playwright's test reads the copied PNG back pixel
by pixel: black inside a Hide, untouched outside it, red along a Mark's edge.

## The clipboard

`navigator.clipboard.write` with a `ClipboardItem` of `image/png`, inside the click that asks for
it (Copy screenshot, or Open GitHub issue form before the link opens the browser, while the window
still has the focus). With boxes the PNG is still being drawn then, so the item is given a promise
of it, which the clipboard waits for; Chromium and WebKit both take one
(<https://developer.mozilla.org/en-US/docs/Web/API/ClipboardItem/ClipboardItem>). The page is at `http://127.0.0.1:8780`, a secure context, which the async
clipboard needs. When it fails, the dialog says why and keeps the report open.
