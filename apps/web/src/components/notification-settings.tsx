/**
 * Settings › Notifications (PLAN.md M27, step 8, and milestone 28): which kinds sluis tells me
 * about, and whether a comment's first words show. Each is a setting, a switch that saves as
 * it's flipped (setting-row.tsx), once for the app. The desktop app's shell shows them as the
 * system's own notifications while sluis runs, and a click on one opens what it's about
 * (lib/shell-open.ts). Send a test goes the whole way, through the worker's notify job; it's
 * offered in the app's own window only, since a browser shows none. Terminals' kind shows only
 * while terminals are switched on (PLAN.md M31), and the agent's only while AI is on (CLAUDE.md,
 * hard rule 10).
 */
import { isAiOnlySetting, NOTIFICATION_KINDS } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { Setting } from "@/components/setting";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useAiOn, useTerminalsOn } from "@/lib/queries";
import { useUpdates } from "@/lib/updates";

/** Each kind's setting, in the kinds' own order. */
const KINDS = NOTIFICATION_KINDS.map((kind) => `notifications.${kind}` as const);

export function NotificationSettings() {
  // The shell is there when the page can ask it about updates: only the app's own window can.
  const inTheApp = useUpdates() !== undefined;
  const test = useMutation({ mutationFn: api.testNotification });
  const terminalsOn = useTerminalsOn().value;
  const ai = useAiOn();

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="What sluis tells you about" className="flex flex-col divide-y rounded-lg border">
        {KINDS.filter((id) => (terminalsOn || id !== "notifications.terminal") && (ai || !isAiOnlySetting(id))).map((id) => (
          <div key={id} className="p-4">
            <Setting id={id} />
          </div>
        ))}
      </section>
      <section aria-label="What a notification shows" className="rounded-lg border p-4">
        <Setting id="notifications.commentPreview" />
      </section>
      {inTheApp ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
              {test.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Send a test
            </Button>
            {test.isSuccess && <span className="text-sm text-muted-foreground">Sent. It shows in a moment, if your system lets sluis show notifications.</span>}
          </div>
          <Problem text={test.isError ? errorMessage(test.error) : null} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">This is a browser, which shows none: they show in the desktop app, while it runs. What you choose here holds there too.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Your system decides how they show, and whether they do: on a Mac in System Settings, Notifications; on Windows in Settings, System, Notifications; on Linux in your desktop's settings.
      </p>
    </div>
  );
}
