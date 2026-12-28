import { Link } from "@tanstack/react-router";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BugReport } from "@/components/bug-report";
import { CommandMenu } from "@/components/command-menu";
import { NavHistory } from "@/components/nav-history";
import { UpdateButton } from "@/components/update-button";
import { TitleBarMark, WindowButtons } from "@/components/window-buttons";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dateTime, timeAgo } from "@/lib/format";
import { useShortcutListener } from "@/lib/shortcuts";
import { useSyncNow } from "@/lib/sync-now";
import { drawsWindowButtons, titleBar } from "@/lib/title-bar";
import { cn } from "@/lib/utils";

function SyncStatus() {
  const [now, setNow] = useState(() => Date.now());

  // Keeps "3 min ago" honest while the page sits open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const { loaded, last, syncing: busy, problem, sync } = useSyncNow(useCallback(() => setNow(Date.now()), []));
  const status = busy ? "Syncing…" : last ? `Synced ${timeAgo(last, now)}` : loaded ? "Not synced yet" : "";

  // One small button: the icon alone on a narrow window, with when it last synced beside it on a
  // wide one; the tooltip and its name say both, and the time to the minute.
  return (
    <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      {problem && (
        <>
          <span role="alert" className="sr-only lg:not-sr-only lg:max-w-64 lg:text-destructive">
            {problem}
          </span>
          <TriangleAlert className="size-4 shrink-0 text-destructive lg:hidden" aria-hidden />
        </>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          {/* aria-disabled while syncing, not disabled: a click then no longer falls through to the title bar's drag region (as in nav-history.tsx). */}
          <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs font-normal text-muted-foreground title-bar:h-6 aria-disabled:opacity-50" aria-disabled={busy} onClick={busy ? undefined : sync} aria-label={`Sync now. ${status}`}>
            <RefreshCw className={cn("size-4 title-bar:size-3.5", busy && "animate-spin motion-reduce:animate-none")} />
            <span aria-live="polite" className="hidden whitespace-nowrap lg:inline">
              {status}
            </span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-64">
          {problem ?? `Sync now. ${status}${last && !busy ? ` (${dateTime(last)})` : ""}`}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * The app's mark, the command menu's search field in the middle (command-menu.tsx: items,
 * views, New item and the agent), and Sync now; before it, in the app's own window, Restart to
 * update once a new version is downloaded (update-button.tsx), then the small bug that opens
 * Report a bug (bug-report.tsx), and after it, in that window on Windows and Linux, the
 * window's own buttons. Beside the search field, the two arrows back and
 * forward through the trail behind (nav-history.tsx), as VS Code's command center has them. The
 * views and the activity are also in the menu on the left (nav-menu.tsx), and the mark sits above
 * it. The mark is the app's icon, a wave over a line in cream on red (logo.tsx): a sluis holds water back.
 *
 * In the desktop app's window the bar is the window's title bar (lib/title-bar.ts), and the
 * browser's mark link isn't there. On a Mac the window's three buttons sit where it was; on
 * Windows and Linux the bar draws the app's icon at its left end and its own three buttons at
 * its right end (window-buttons.tsx).
 * Dragging the bar anywhere but on the search field or a button moves the window (the shell's
 * own script reads the attribute; double-clicking it zooms or maximizes the window, as a title
 * bar does).
 */
export function TopBar() {
  const bar = titleBar();
  const buttons = drawsWindowButtons(bar);
  // The bar is on every page, so what listens for every shortcut is here.
  useShortcutListener();
  return (
    // In the desktop app's title bar (index.css), the bar and its parts are smaller, as in code-server.
    <header
      data-slot="top-bar"
      {...(bar && { "data-tauri-drag-region": "deep" })}
      className={cn(
        "flex items-center gap-2 border-b py-2 pr-2 pl-2 sm:gap-4 sm:pr-4 md:grid md:grid-cols-[1fr_minmax(16rem,32rem)_1fr]",
        // The window's buttons end at the window's edge.
        buttons && "pr-0 sm:pr-0",
      )}
    >
      {bar === "mac" ? (
        // Room for the window's three buttons, which the shell places (main.rs): they end 73 points from the left.
        <div data-slot="window-buttons" aria-hidden className="h-full w-19 shrink-0" />
      ) : buttons ? (
        // The app's icon at the bar's left end, where Windows' own title bar has it; the column's
        // rest stays empty, so the middle column keeps the middle. A click on it does nothing, and
        // a drag moves the window like the rest of the bar.
        <TitleBarMark />
      ) : (
        <Link
          to="/"
          aria-label="sluis"
          title="sluis"
          className="flex size-8 shrink-0 title-bar:size-5 title-bar:rounded-md items-center justify-center overflow-hidden rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Logo className="size-full" />
        </Link>
      )}
      {/* The arrows beside the search field, as VS Code's command center has them; the search takes what they leave. */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <NavHistory />
        <CommandMenu />
      </div>
      {/* One row at every width: Update, Report a bug, Sync now and the window's buttons at the bar's end. */}
      <div className={cn("flex shrink-0 items-center justify-end gap-1", buttons && "self-stretch")}>
        <UpdateButton />
        <BugReport />
        <SyncStatus />
        <WindowButtons />
      </div>
    </header>
  );
}
