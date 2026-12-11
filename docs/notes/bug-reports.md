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
the same in a browser. It keeps what was scrolled (`restoreScrollPosition`: the scroll becomes a
transform on the clone's children). What it can't show is what the page doesn't hold as elements,
like a scroll bar drawn by the system. The dialog's own overlay and content and Radix's popups
(the bug's tooltip) are left out by `filter`.

Seen in Chromium (Playwright): the image is the window's size times `devicePixelRatio`, and matches
the page in the light and the dark theme. Not seen yet: the app's own window on a Mac (WebKit),
Windows (WebView2) and Linux (WebKitGTK), the screenshot and the clipboard there both.

## The clipboard

`navigator.clipboard.write` with a `ClipboardItem` of `image/png`, inside the click that asks for
it (Copy screenshot, or Open GitHub issue form before the link opens the browser, while the window
still has the focus). The page is at `http://127.0.0.1:8780`, a secure context, which the async
clipboard needs. When it fails, the dialog says why and keeps the report open.
