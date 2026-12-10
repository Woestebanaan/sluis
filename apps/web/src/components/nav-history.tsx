/**
 * Go back and go forward through the pages visited, the two arrows of VS Code's title bar: the
 * router's own history, so "back" returns to where the page came from and "forward" to where it
 * went after. Each sits disabled at its end of the trail — the router's own useCanGoBack, and
 * here too for forward, which the router doesn't answer for. Alt+Left and Alt+Right do the same,
 * as in VS Code.
 */
import { useCanGoBack, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Whether a page lies forward. The router numbers every entry of the history, and one lies
 * forward while the page sits below the highest number reached; a push opens a new page and
 * throws away whatever was forward, so it sets the high-water mark, and anything else only moves
 * within what's there. The browser's own history length can't answer this: it counts the pages
 * from before the app opened too.
 */
function useCanGoForward(): boolean {
  const router = useRouter();
  const [canGoForward, setCanGoForward] = useState(false);
  useEffect(() => {
    let highest = router.history.location.state.__TSR_index;
    return router.history.subscribe(({ location, action }) => {
      const index = location.state.__TSR_index;
      highest = action.type === "PUSH" ? index : Math.max(highest, index);
      setCanGoForward(index < highest);
    });
  }, [router]);
  return canGoForward;
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground title-bar:size-6" disabled={disabled} onClick={onClick} aria-label={label}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/** The two arrows beside the search field in the top bar, as small as the sync button and smaller in the title bar. */
export function NavHistory() {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();

  // Alt+Left and Alt+Right, as in VS Code; they do nothing when the way is closed.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === "ArrowLeft" && canGoBack) {
        event.preventDefault();
        router.history.back();
      } else if (event.key === "ArrowRight" && canGoForward) {
        event.preventDefault();
        router.history.forward();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, canGoBack, canGoForward]);

  return (
    <ButtonGroup data-slot="nav-history" aria-label="Page history" className="shrink-0">
      <NavButton label="Go back" disabled={!canGoBack} onClick={() => router.history.back()}>
        <ArrowLeft className="size-4 title-bar:size-3.5" />
      </NavButton>
      <NavButton label="Go forward" disabled={!canGoForward} onClick={() => router.history.forward()}>
        <ArrowRight className="size-4 title-bar:size-3.5" />
      </NavButton>
    </ButtonGroup>
  );
}