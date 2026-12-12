/**
 * A view's own tools, at the end of the filter bar's line (PLAN.md section 15). The page holds the
 * place (ViewToolsContext), the filter bar draws it after its own controls, and the view under the
 * bar puts its tools there (ViewTools), so they're the view's to draw and the bar's to lay out.
 * Also what those tools share: how many items show (ViewCount), and "Options" over switches that
 * each say what they do (ViewOptions, OptionSwitch). A view's "Go to the selected item" is the
 * last of its tools, with its expand and collapse just before it.
 */
import { SlidersHorizontal } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";

/** The place on the filter bar's line: null until the bar has drawn it. */
export const ViewToolsContext = createContext<HTMLElement | null>(null);

/** Draws a view's tools on the filter bar's line. */
export function ViewTools({ children }: { children: ReactNode }) {
  const place = useContext(ViewToolsContext);
  return place ? createPortal(children, place) : null;
}

/**
 * How many items show ("37 items", "12 shown"): first among a view's tools and with room kept for it, so the
 * tools and the bar's own controls stay put when it changes and while the view loads (no children then).
 * `unseen`: said to a screen reader only, as it changes, and not on the line (the graph's and the list's, since
 * 2026-12-12: the line is for buttons).
 */
export function ViewCount({ children, unseen = false }: { children: ReactNode; unseen?: boolean }) {
  return (
    <p role="status" className={unseen ? "sr-only" : "min-w-[4.5rem] px-1 text-right text-sm text-muted-foreground tabular-nums"}>
      {children}
    </p>
  );
}

/** "Options": a view's switches, each with a sentence that says what it does. */
export function ViewOptions({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="px-2" title={title}>
          <SlidersHorizontal />
          Options
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1">
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function OptionSwitch({ id, label, says, checked, onChange }: { id: string; label: string; says: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-md px-2 py-1.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Label htmlFor={id} className="text-sm font-normal">
          {label}
        </Label>
        <p id={`${id}-says`} className="text-xs text-muted-foreground">
          {says}
        </p>
      </div>
      <Switch id={id} size="sm" className="mt-1" checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-says`} />
    </div>
  );
}
