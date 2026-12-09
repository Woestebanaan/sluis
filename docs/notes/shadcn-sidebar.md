# shadcn's Sidebar, twice on one page

Checked 2026-11-09, against the Radix flavor installed in `apps/web/src/components/ui/sidebar.tsx`
and the docs at <https://ui.shadcn.com/docs/components/radix/sidebar>.

The details and the agent each use shadcn's Sidebar (`apps/web/src/components/resizable-sidebar.tsx`).
The component is made for one sidebar per page, and that shapes how they're built.

## What shadcn supports

- The docs say to wrap the app in one `SidebarProvider`. For several sidebars they only mention
  setting `--sidebar-width` in the provider's `style`. Nothing about nesting providers.
- One provider holds one open state. Two `Sidebar`s under it open and close together
  ([#5651](https://github.com/shadcn-ui/ui/issues/5651), closed). The usual answer there is one
  provider per sidebar.
- Independent sidebars under one provider was asked for in
  [#8868](https://github.com/shadcn-ui/ui/issues/8868). shadcn's answer: "I looked into this but
  the implementation became too complex for single-sidebar, which accounts for 90% of cases."
- With one provider per sidebar, each registers its own `keydown` listener on `window` for
  Ctrl/⌘+B, and all of them write the same `sidebar_state` cookie
  ([#9335](https://github.com/shadcn-ui/ui/issues/9335), open). The open PR
  [#9341](https://github.com/shadcn-ui/ui/pull/9341) adds `shortcut?: string | null` and
  `cookieName?: string` props to `SidebarProvider`. Not merged as of this date.

## What the installed component does

- `collapsible="offcanvas"` and `"icon"` render the desktop sidebar as `hidden md:block`, and below
  768px (`useIsMobile`) as a `Sheet` over the page. That can't be turned off without editing the
  component.
- `collapsible="none"` renders one plain `div` (`flex h-full w-(--sidebar-width) flex-col
  bg-sidebar`), with the same look but no sheet, no collapsing and no `data-state`.
- Ctrl/⌘+B calls `toggleSidebar`, which goes through `setOpen` and so through a controlled
  provider's `onOpenChange`. Nothing else in the provider calls `setOpen`, so a provider whose
  `onOpenChange` ignores calls doesn't react to the shortcut.

## What we do

- Each sidebar has its own `SidebarProvider`. The details' provider wraps the layout so pages
  and toasts can open it. The agent's sits inside it, with `className="contents"`, so its
  wrapper `div` doesn't change the layout.
- Both use `collapsible="none"`, so they stay in the layout at every window size. That's on
  purpose: the agent never slid over the page, and that's how I like it. Collapsing to a strip,
  hiding altogether (the details, while nothing is selected), `data-state` and the width
  transition are in `resizable-sidebar.tsx`.
- Only the details answer Ctrl/⌘+B. The agent's provider gets an `onOpenChange` that ignores the
  call, and its buttons set its state directly. This keeps `components/ui/sidebar.tsx` as the
  shadcn CLI installed it. If #9341 is merged, `shortcut={null}` on the agent's provider does the
  same.
- The shared `sidebar_state` cookie is still written on Ctrl/⌘+B. Nothing reads it: the app has
  no server rendering.
