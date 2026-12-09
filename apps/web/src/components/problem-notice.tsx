import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/format";

/** A whole-page message for when there's nothing else to show. */
export function ProblemNotice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="alert" className="mx-auto flex max-w-xl flex-col items-start gap-3 p-8 text-sm">
      <h1 className="text-base font-semibold">{title}</h1>
      {children && <div className="flex flex-col items-start gap-3 text-muted-foreground">{children}</div>}
    </div>
  );
}

/** A request that failed: what went wrong, and the one thing to do about it. */
export function RequestProblem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const message = errorMessage(error, "The request failed.");
  return (
    <ProblemNotice title="This didn't load.">
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </ProblemNotice>
  );
}
