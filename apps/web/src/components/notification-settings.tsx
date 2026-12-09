/**
 * Settings › Notifications (PLAN.md M27, step 8): which kinds sluis tells me about, and whether a
 * comment's first words show, saved once for the app (/api/settings/notifications). The desktop
 * app's shell shows them as the system's own notifications while sluis runs, and a click on one
 * opens what it's about (lib/shell-open.ts). Send a test goes the whole way, through the worker's
 * notify job; it's offered in the app's own window only, since a browser shows none.
 */
import { NOTIFICATION_KIND_LABELS, NOTIFICATION_KINDS, type NotificationSettings as Settings } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useId } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys, useNotificationSettings } from "@/lib/queries";
import { useUpdates } from "@/lib/updates";

export function NotificationSettings() {
  const query = useNotificationSettings();
  const client = useQueryClient();
  // The shell is there when the page can ask it about updates: only the app's own window can.
  const inTheApp = useUpdates() !== undefined;
  const save = useMutation({ mutationFn: api.saveNotificationSettings, onSuccess: (saved) => client.setQueryData(queryKeys.notifications, saved) });
  const test = useMutation({ mutationFn: api.testNotification });

  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error)} />;
  // What's being saved shows at once; a save that fails goes back to what's saved, and says why.
  const settings = save.isPending ? save.variables : query.data;
  const change = (next: Settings) => {
    save.reset();
    save.mutate(next);
  };

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="What sluis tells you about" className="flex flex-col divide-y rounded-lg border">
        {NOTIFICATION_KINDS.map((kind) => (
          <SwitchRow
            key={kind}
            label={NOTIFICATION_KIND_LABELS[kind].label}
            description={NOTIFICATION_KIND_LABELS[kind].description}
            checked={settings.kinds[kind]}
            onChange={(on) => change({ ...settings, kinds: { ...settings.kinds, [kind]: on } })}
          />
        ))}
      </section>
      <section aria-label="What a notification shows" className="rounded-lg border">
        <SwitchRow
          label="A comment's first words"
          description="Shows how a comment starts in its notification. Off, it says only who commented on which item: notifications can show on a locked screen."
          checked={settings.commentPreview}
          onChange={(commentPreview) => change({ ...settings, commentPreview })}
        />
      </section>
      <Problem text={save.isError ? errorMessage(save.error) : null} />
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

function SwitchRow({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 p-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor={id} className="text-sm font-medium">
          {label}
        </Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
