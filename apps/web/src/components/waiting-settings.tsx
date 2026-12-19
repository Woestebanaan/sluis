/**
 * The settings whose line was changed outside sluis and isn't used yet, at the top of the
 * settings page: sluis asks first, since each decides where a token is sent, what a change of
 * mine writes, what the agent may do without asking, or what a terminal runs and reaches. "Use
 * it" says yes to what the line said when the page showed it; "Put it back" writes what's in use
 * into the file again. It's a question and no error, and looks like one (2026-12-19: "the error
 * messages looks as if something failed"): what differs is listed place by place
 * (lib/value-changes.ts), and both values whole are behind Show both in full.
 */
import { type SettingId, type SettingsView } from "@planner/core";
import { PencilLine } from "lucide-react";
import { useId, useState } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useConfirmSettings } from "@/lib/queries";
import { putBack, waitingSettings, whyAsked, type WaitingChange, type WaitingSetting } from "@/lib/setting-rows";

/** What one place lost and got, a line each. */
function Change({ change }: { change: WaitingChange }) {
  const line = (sign: "+" | "−", text: string, index: number) => (
    <li key={`${sign} ${index}`} className={`flex gap-2 px-2 ${sign === "+" ? "bg-emerald-500/10" : "bg-muted text-muted-foreground"}`}>
      <span aria-label={sign === "+" ? "Added" : "Taken out"} className="shrink-0 select-none">
        {sign}
      </span>
      <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">{text === "" ? "(an empty line)" : text}</span>
    </li>
  );
  return (
    <div className="flex flex-col gap-1">
      {change.place && <p className="text-xs text-muted-foreground wrap-anywhere">{change.place}</p>}
      {change.reordered ? (
        <p className="text-xs">The same, in another order.</p>
      ) : (
        <ul className="max-h-60 overflow-y-auto rounded-md border font-mono text-xs leading-5">
          {change.removed.map((text, index) => line("−", text, index))}
          {change.added.map((text, index) => line("+", text, index))}
        </ul>
      )}
    </div>
  );
}

/** Both values whole: short ones beside their names, and a list of objects in boxes of their own. */
function Both({ setting, boxed }: { setting: WaitingSetting; boxed: boolean }) {
  const value = boxed ? "max-h-60 overflow-auto rounded-md border bg-muted/40 px-2 py-1 font-mono text-xs whitespace-pre-wrap wrap-anywhere" : "break-all";
  return (
    <dl className={boxed ? "flex flex-col gap-1 text-xs" : "grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm"}>
      <dt className="text-muted-foreground">In use now</dt>
      <dd className={value}>{setting.inUse}</dd>
      <dt className="text-muted-foreground">The file says</dt>
      <dd className={value}>{setting.fileSays}</dd>
    </dl>
  );
}

export function WaitingSettings({ view }: { view: SettingsView }) {
  const waiting = waitingSettings(view);
  const confirm = useConfirmSettings();
  const back = useChangeSettings();
  const titleId = useId();
  const [whole, setWhole] = useState<ReadonlySet<SettingId>>(new Set());
  if (waiting.length === 0) return null;
  const busy = confirm.isPending || back.isPending;
  const use = (ids: readonly SettingId[]) => {
    back.reset();
    confirm.mutate(Object.fromEntries(ids.map((id) => [id, view.held[id]])));
  };
  const refused = confirm.error instanceof ApiError ? confirm.error.fields : {};
  const several = waiting.length > 1;
  // What went wrong that isn't said at one of the settings.
  const problem = back.isError ? errorMessage(back.error) : confirm.isError && !waiting.some(({ id }) => refused[id]) ? errorMessage(confirm.error) : null;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4">
      <div className="flex gap-3">
        <PencilLine aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <h2 id={titleId} className="text-sm font-medium">
            {several ? "Use your changes to settings.jsonc?" : "Use your change to settings.jsonc?"}
          </h2>
          <p className="text-sm text-muted-foreground">
            The file was changed outside sluis. {several ? "These settings decide" : "This setting decides"} {whyAsked(waiting.map(({ id }) => id))}, so sluis asks first. Until you choose, nothing changes.
          </p>
        </div>
      </div>
      <ul aria-label="Settings that wait for your yes" className="flex flex-col divide-y rounded-md border bg-background">
        {waiting.map((setting) => {
          const { id, title, changes } = setting;
          const open = whole.has(id);
          return (
            <li key={id} aria-label={title} className="flex flex-col gap-2 p-3">
              <span className="text-sm font-medium" title={id}>
                {title}
              </span>
              {changes ? changes.map((change, index) => <Change key={index} change={change} />) : <Both setting={setting} boxed={false} />}
              {changes && open && <Both setting={setting} boxed />}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" disabled={busy} title="Uses what the file says from now on" onClick={() => use([id])}>
                  Use it
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  title="Writes what's in use now into settings.jsonc again"
                  onClick={() => {
                    confirm.reset();
                    back.mutate(putBack(view, id));
                  }}
                >
                  Put it back
                </Button>
                {changes && (
                  <Button type="button" size="sm" variant="ghost" className="ml-auto text-muted-foreground" aria-expanded={open} onClick={() => setWhole(new Set(open ? [...whole].filter((one) => one !== id) : [...whole, id]))}>
                    {open ? "Hide the full text" : "Show both in full"}
                  </Button>
                )}
              </div>
              <Problem text={refused[id] ?? null} />
            </li>
          );
        })}
      </ul>
      {several && (
        <div>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => use(waiting.map(({ id }) => id))}>
            Use all
          </Button>
        </div>
      )}
      <Problem text={problem} />
    </section>
  );
}
