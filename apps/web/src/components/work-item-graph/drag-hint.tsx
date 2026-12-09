import { cn } from "cn";
import { CircleAlert, Move } from "lucide-react";

/** While a card is dragged: what dropping it here would do, or why it isn't allowed. */
export interface DragHintState {
  message: string;
  valid: boolean;
}

/** The hint under the canvas while a card is dragged. How a move went is a toast, from the changes flow. */
export function DragHint({ hint }: { hint: DragHintState | null }) {
  return (
    <div role="status" aria-live="polite">
      {hint && (
        <div
          className={cn(
            "flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm text-card-foreground shadow-md",
            !hint.valid && "border-destructive/50",
          )}
        >
          {hint.valid ? <Move aria-hidden className="size-4 shrink-0 text-emerald-600" /> : <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" />}
          <span className="min-w-0">{hint.message}</span>
        </div>
      )}
    </div>
  );
}
