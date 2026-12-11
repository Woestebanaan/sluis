/**
 * Go back and go forward through the trail behind, the two arrows of VS Code's title bar: the
 * router's own history, so "back" returns to where the page came from and "forward" to where it
 * went after — the pages and the items picked on the way, as the browser's own history keeps
 * them. Each sits disabled at its end of the trail — the router's own useCanGoBack, and here too
 * for forward, which the router doesn't answer for. Alt+Left and Alt+Right do the same on Windows
 * and Linux, and Cmd+[ and Cmd+] on a Mac, where Option+Left is the text cursor's own and Mac
 * apps and browsers use Cmd+[; as in VS Code, the keys stay out of text fields.
 */
import { useCanGoBack, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isMac, isTyping } from "@/lib/keys";

/**
 * Whether a page lies forward. The router numbers every entry of the history, and one lies
 * forward while the page sits below the highest number reached; a push opens a new page and
 * throws away whatever was forward, so it sets the high-water mark, and anything else only moves
 * within what's there. The browser's own history length can't answer this: it counts the pages
 * from before the app opened too.
 *
 * main.tsx raises the mark on every entry, for as long as the app lives: the bar can be away when
 * an entry arrives — the root's not-found and error pages replace the layout — and a mark that
 * missed a push still sits high when the bar comes back, with Forward enabled and nothing ahead
 * of it. A reload starts it over: the browser then keeps the forward entries, but the app can't
 * see how far they reach, so Forward sits disabled after a reload until the next push or back.
 */
let highest = Number.NEGATIVE_INFINITY;

/** Raises the mark to an entry the router reached: a push throws the forward entries away, so it sets the mark, and anything else only moves within what's there. */
export function raiseMark(index: number, pushed: boolean): void {
  highest = pushed ? index : Math.max(highest, index);
}

/** Whether a page lies forward, for the arrow here and the command menu's Go forward. */
export function useCanGoForward(): boolean {
  const router = useRouter();
  // main.tsx raised the mark to where the app is when it loaded, before the bar first mounts, so
  // the first render only reads the mark; the bar never writes it.
  const [canGoForward, setCanGoForward] = useState(() => router.history.location.state.__TSR_index < highest);
  useEffect(() => {
    // main.tsx raises the mark first: it subscribed when the app loaded, before this bar did.
    return router.history.subscribe(({ location }) => setCanGoForward(location.state.__TSR_index < highest));
  }, [router]);
  return canGoForward;
}

function NavButton({ label, shortcut, keyShortcuts, atEnd, onClick, children }: { label: string; shortcut: string; keyShortcuts: string; atEnd: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* aria-disabled, not disabled: the button stays focusable and keeps its tooltip, and a click on it at the end of the trail no longer falls through to the title bar's drag region. */}
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground title-bar:size-6 aria-disabled:opacity-50" aria-disabled={atEnd} aria-label={label} aria-keyshortcuts={keyShortcuts} onClick={atEnd ? undefined : onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start">
        {label} ({shortcut})
      </TooltipContent>
    </Tooltip>
  );
}

/** The two arrows beside the search field in the top bar, as small as the sync button and smaller in the title bar. */
export function NavHistory() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();
  const mac = isMac();

  // Alt+Left and Alt+Right on Windows and Linux, Cmd+[ and Cmd+] on a Mac, as in VS Code. They
  // stay out of fields, where the keys belong to the text, and out of anything a handler has
  // already taken; they do nothing when the way is closed. The state is read when the key is
  // pressed, so the listener is added once.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || isTyping(event.target)) return;
      const plain = isMac()
        ? event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
        : event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!plain) return;
      const back = isMac() ? event.key === "[" : event.key === "ArrowLeft";
      const forward = isMac() ? event.key === "]" : event.key === "ArrowRight";
      if ((back && router.history.canGoBack()) || (forward && router.history.location.state.__TSR_index < highest)) {
        event.preventDefault();
        if (back) router.history.back();
        else router.history.forward();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <ButtonGroup aria-label="Page history" className="shrink-0">
      <NavButton label="Go back" shortcut={mac ? "⌘[" : "Alt+←"} keyShortcuts={mac ? "Meta+[" : "Alt+ArrowLeft"} atEnd={!canGoBack} onClick={() => router.history.back()}>
        <ArrowLeft className="size-4 title-bar:size-3.5" />
      </NavButton>
      <NavButton label="Go forward" shortcut={mac ? "⌘]" : "Alt+→"} keyShortcuts={mac ? "Meta+]" : "Alt+ArrowRight"} atEnd={!canGoForward} onClick={() => router.history.forward()}>
        <ArrowRight className="size-4 title-bar:size-3.5" />
      </NavButton>
    </ButtonGroup>
  );
}