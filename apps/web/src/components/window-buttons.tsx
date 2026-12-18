/**
 * What the page draws for the window's title bar on Windows and Linux
 * (docs/notes/desktop.md, "On Windows and Linux too"): the window has no title bar of its own
 * there, so the top bar draws Minimize, Maximize or Restore, and Close at its right end, as
 * Windows' own title bar has them, and asks the shell to do each (lib/title-bar.ts), with the
 * app's icon at the bar's left end (TitleBarMark), where Windows' own title bar has it. On a
 * Mac the system's own buttons sit over the bar and no icon is drawn; in a browser there are no
 * buttons, and the mark is the bar's own link at its left end.
 *
 * Also BareTitleBar: for the pages without the top bar, the bar's height to move the window by,
 * with the icon and the buttons on Windows and Linux, so no page leaves the window without a way
 * to move or close it.
 */
import { useEffect, useState, type ReactNode } from "react";
import { drawsWindowButtons, titleBar, windowAction, windowMaximized, type WindowAction } from "@/lib/title-bar";
import { cn } from "@/lib/utils";

/** Whether the window fills the screen. The page's own size changes whenever that does, so it asks again then. */
function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let current = true;
    const ask = () =>
      void windowMaximized(window).then(
        (answer) => current && setMaximized(answer),
        () => undefined,
      );
    ask();
    window.addEventListener("resize", ask);
    return () => {
      current = false;
      window.removeEventListener("resize", ask);
    };
  }, []);
  return maximized;
}

/** One of the three: Windows' own size, the bar's full height and 46 wide, and the glyph drawn in one thin line. */
function WindowButton({ label, action, close, children }: { label: string; action: WindowAction; close?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      // Not in the tab order, as Windows' own aren't: the system's keys (Alt+F4 among them) do the same from anywhere.
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={() => void windowAction(window, action).catch(() => undefined)}
      className={cn(
        "inline-flex w-11.5 items-center justify-center text-foreground/80 outline-none hover:bg-accent hover:text-foreground active:bg-accent/70",
        // Windows' own red, with a white glyph.
        close && "hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/85",
      )}
    >
      <svg aria-hidden viewBox="0 0 10 10" className="size-2.5 fill-none stroke-current" strokeWidth={1}>
        {children}
      </svg>
    </button>
  );
}

/** Minimize, Maximize or Restore, and Close, flush with the bar's right end and as tall as it. Only in the app's window on Windows and Linux. */
export function WindowButtons() {
  return drawsWindowButtons(titleBar()) ? <TheThree /> : null;
}

function TheThree() {
  const maximized = useMaximized();
  return (
    <div data-slot="window-buttons" className="ml-2 flex shrink-0 self-stretch">
      <WindowButton label="Minimize" action="minimize">
        <path d="M0 5.5h10" shapeRendering="crispEdges" />
      </WindowButton>
      {maximized ? (
        <WindowButton label="Restore" action="toggle_maximize">
          <path d="M2.5 2.5v-2h7v7h-2" shapeRendering="crispEdges" />
          <rect x="0.5" y="2.5" width="7" height="7" shapeRendering="crispEdges" />
        </WindowButton>
      ) : (
        <WindowButton label="Maximize" action="toggle_maximize">
          <rect x="0.5" y="0.5" width="9" height="9" shapeRendering="crispEdges" />
        </WindowButton>
      )}
      <WindowButton label="Close" action="close" close>
        <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
      </WindowButton>
    </div>
  );
}

/**
 * The app's icon at the title bar's left end, where Windows' own title bar has it (asked for
 * 2026-12-11), the same on Windows and Linux. It's the desktop app's own icon
 * (public/app-icon.svg, the copy scripts/render-icons.mjs makes of the shell's icon.svg), which
 * the top bar shows as its mark in a browser too. Nothing happens on a click: it's a plain
 * picture, not a link, not a button and not in the tab order, so the shell's drag script takes a
 * press on it as one on the bar, and a drag moves the window and a double click maximizes it, as
 * anywhere else on the bar.
 * `draggable={false}` keeps the browser from dragging the picture itself. Only in the app's
 * window on Windows and Linux.
 */
export function TitleBarMark() {
  if (!drawsWindowButtons(titleBar())) return null;
  return <img data-slot="title-bar-mark" src="/app-icon.svg" alt="" draggable={false} className="size-5 shrink-0 rounded-md" />;
}

/**
 * For a page without the top bar (the not-found and error pages): an empty bar of the top bar's
 * height that moves the window, with the app's icon at its left end and the window's buttons at
 * its right on Windows and Linux. Nothing in a browser.
 */
export function BareTitleBar() {
  if (!titleBar()) return null;
  return (
    <div data-slot="bare-title-bar" data-tauri-drag-region="deep" className="flex h-9.5 shrink-0 items-center justify-between pl-2 select-none">
      <TitleBarMark />
      <WindowButtons />
    </div>
  );
}
