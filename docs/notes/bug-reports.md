# Bug reports: GitHub's new-issue form, and the screenshot

What Report a bug (`apps/web/src/components/bug-report.tsx`, `lib/bug-report.ts`,
`lib/screenshot.ts`; `PLAN.md` section 15, "Reporting a bug") leans on, checked on 2026-12-11.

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

## The screenshot

Drawn by the page itself with modern-screenshot 4.7.0 (MIT, no dependencies): it clones the page
with each element's computed style into an SVG `foreignObject` and draws that on a canvas. No
system API is asked, so no "Screen Recording" permission on a Mac, no code in the shell, and it is
the same in a browser. The dialog's own overlay and content and Radix's popups (the bug's
tooltip) are left out by `filter`. Two options it needs, both found on 2026-12-11 before 0.58.0
went out, with a list scrolled before the dialog opened:

- **`features: { restoreScrollPosition: true }`.** It's off by default (`isEnable` in its
  `index.mjs`), and without it every scrolled list, column and panel is drawn from its top. On, the
  scroll becomes a transform on the clone's children. What that can't redo: a header that sticks
  to the top of a scrolled list (`position: sticky`) scrolls away with the rows in the image. The
  rows are where they were.
- **`style: { margin: "0" }`** on the body: drawn on its own in the SVG, it gets the browser's
  own 8-pixel margin back, which pushed the page 8 pixels right and down, a dark band at the top
  and left, and cut its right and bottom edges.

What it can't show is what the page doesn't hold as elements, like a scroll bar the system draws.

Seen in Chromium and in WebKit (Playwright's builds, Safari's engine): the image is the window's
size times `devicePixelRatio` (2560 × 1600 for 1280 × 800 at 2×), matches the page in the light
and the dark theme, scrolled as it was, in about 0.8 seconds; and Copy screenshot put it on the
clipboard in both. Not seen yet: the app's own window on a Mac (WKWebView), Windows (WebView2) and
Linux (WebKitGTK).

## The clipboard

`navigator.clipboard.write` with a `ClipboardItem` of `image/png`, inside the click that asks for
it (Copy screenshot, or Open GitHub issue form before the link opens the browser, while the window
still has the focus). The page is at `http://127.0.0.1:8780`, a secure context, which the async
clipboard needs. When it fails, the dialog says why and keeps the report open.
