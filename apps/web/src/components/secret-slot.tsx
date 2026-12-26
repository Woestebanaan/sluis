/**
 * A setting that takes a token or a key, as its row shows it (PLAN.md milestone 28): not a
 * field but a window on Secrets, framed and marked "Kept in Secrets". The setting only names a
 * secret, `${secret:jira.read}`. The slot shows that secret as Secrets has it: whether a value
 * is saved, what it's opened for, and the day it runs out. Its value is added or replaced right
 * here, which saves it in Secrets and nowhere else: no value ever passes through a setting or
 * into settings.jsonc. Picking another name is what changes the setting's line.
 *
 * The choice is among the secrets saved for the use the setting needs; the one it names now
 * stays listed when it isn't saved yet, or is saved for the other use, and says so. A secret
 * saved for the other use isn't replaced from here, since another setting may open it for that:
 * Secrets is where it's saved again.
 *
 * Nothing saved is a fault only where something waits for it: a connected tool's read token,
 * without which nothing is read (lib/secret-rows.ts). A write token or a model's key that
 * isn't saved is a choice, and its slot says so without alarm.
 *
 * A token saved for a tool that isn't connected does nothing yet, and the slot says so right
 * where it was saved, with what the tool still needs: its rows are above the token's.
 */
import { connectionNeeds, listWords, SECRET_USE_WORDS, secretNameOf, secretReference, SOURCE_LABELS, SOURCE_SLOT, toolOfSetting, useMismatch, type SettingId } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowUpRight, CalendarDays, KeyRound, Lock } from "lucide-react";
import { useId, useState } from "react";
import { Problem } from "@/components/item-actions";
import { NO_KEY, RunsOut, useShowSecrets, ValueInput } from "@/components/secret-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { dayDate, errorMessage } from "@/lib/format";
import { useConnections, useSecrets, useSettings, useSettingsList } from "@/lib/queries";
import { secretsToMind, soonWords } from "@/lib/secret-rows";
import { controlOf, settingOfId, valuesOf } from "@/lib/setting-rows";

/** The colour of everything that's Secrets' in the settings' list. */
const KEY = "text-amber-700 dark:text-amber-400";

/** What the row hands it: the part of a control's props (setting-row.tsx) that a slot uses. */
interface SlotProps {
  id: SettingId;
  value: unknown;
  pending: { value: unknown } | undefined;
  controlId: string;
  describedBy: string;
  invalid: boolean;
  save: (value: unknown) => void;
}

export function SecretSlot({ id, value, pending, controlId, describedBy, invalid, save }: SlotProps) {
  const view = useSecrets().data;
  const secrets = view?.secrets;
  const show = useShowSecrets();
  const list = useSettingsList();
  const control = controlOf(id, list);
  const use = control.kind === "secret" ? control.use : "read";
  const title = settingOfId(id, list).title;
  const thing = id.endsWith(".key") ? "key" : "token";
  const named = secretNameOf(pending ? pending.value : value) ?? "";
  const fitting = (secrets ?? []).filter((secret) => secret.saved && secret.use === use);
  const current = secrets?.find((secret) => secret.name === named);
  const saved = current?.saved === true;
  const otherUse = saved && current.use !== use ? current.use : undefined;
  const wrong = !secrets || !named ? null : !saved ? "not saved yet" : otherUse ? `saved for ${SECRET_USE_WORDS[otherUse].label.toLowerCase()}` : null;
  const locked = view && !view.canSave[use] ? NO_KEY : undefined;
  const values = valuesOf(useSettings().data);
  // The tool this is a token of, when it's a tool's, and what its connection still needs.
  const source = toolOfSetting(id, useConnections());
  const tool = source ? { needs: SOURCE_SLOT[source], name: SOURCE_LABELS[source] } : undefined;
  const needs = tool ? connectionNeeds(values)[tool.needs] : [];
  const missing = secrets !== undefined && secretsToMind(values, secrets, new Date()).some((one) => one.name === named && one.about === "missing");

  const inputId = useId();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const back = () => {
    setTyping(false);
    setText("");
  };
  const keep = useMutation({
    mutationFn: api.saveSecret,
    onSuccess: (next) => {
      show(next);
      back();
    },
  });
  const submit = () => {
    if (named && text.trim() && !keep.isPending) keep.mutate({ name: named, use, value: text.trim(), expiresAt: day });
  };
  const soon = saved ? soonWords(current.expiresAt, new Date()) : undefined;
  const doing = saved ? "Replace" : "Add";

  return (
    <div className="flex flex-col gap-1.5">
      <div data-secret-slot={named} className="relative mt-1 rounded-lg border border-dashed border-amber-600/50 bg-amber-500/5">
        <span className={cn("absolute -top-2 left-3 flex items-center gap-1 bg-background px-1.5 text-[10px] font-medium tracking-wider uppercase", KEY)}>
          <Lock className="size-2.5" aria-hidden />
          Kept in Secrets
        </span>
        <div className="flex flex-wrap items-center gap-2 px-3 pt-3 pb-2.5">
          <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-500/15", KEY)}>
            <KeyRound className="size-3.5" />
          </span>
          <Select
            value={named}
            onValueChange={(name) => {
              if (name !== named) save(secretReference(name));
            }}
          >
            <SelectTrigger
              id={controlId}
              size="sm"
              aria-describedby={describedBy}
              aria-invalid={invalid || otherUse || missing ? true : undefined}
              title="Which secret this setting names. Pick another one saved for the same use."
              className="h-7 w-auto max-w-full gap-1 border-transparent bg-transparent px-1.5 font-mono text-sm font-medium shadow-none hover:bg-background"
            >
              {/* The name alone: the badges beside it say how it's saved. */}
              <SelectValue placeholder="Choose a secret">{named}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {named && !fitting.some((secret) => secret.name === named) && (
                <SelectItem value={named} className="font-mono">
                  {named}
                  {wrong ? ` (${wrong})` : ""}
                </SelectItem>
              )}
              {fitting.map((secret) => (
                <SelectItem key={secret.name} value={secret.name} className="font-mono">
                  {secret.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {secrets && named && (
            <Badge variant={otherUse || missing ? "destructive" : saved ? "secondary" : "outline"}>{!saved ? "Not saved" : otherUse ? `Saved for ${SECRET_USE_WORDS[otherUse].label.toLowerCase()}` : "Saved"}</Badge>
          )}
          <Badge variant="outline" title={SECRET_USE_WORDS[use].description}>
            {SECRET_USE_WORDS[use].label}
          </Badge>
          {saved && current.expiresAt && (
            <span className={cn("flex items-center gap-1 text-xs", soon ? "font-medium text-destructive" : "text-muted-foreground")}>
              <CalendarDays className="size-3.5" aria-hidden />
              Runs out {dayDate(current.expiresAt)}
              {soon ? `, ${soon}` : ""}
            </span>
          )}
          {!typing && (
            <span className="ml-auto flex items-center gap-1">
              {named && !otherUse && (
                <Button
                  type="button"
                  size="sm"
                  variant={missing ? "default" : "outline"}
                  className="h-7"
                  disabled={locked !== undefined}
                  title={locked}
                  aria-label={`${doing} ${named}`}
                  onClick={() => {
                    setDay(current?.expiresAt ?? null);
                    setTyping(true);
                  }}
                >
                  {saved ? "Replace" : `Add the ${thing}`}
                </Button>
              )}
              <Button asChild size="sm" variant="ghost" className="h-7 text-muted-foreground" title="Every secret sluis keeps, and what uses each">
                <Link to="/settings" search={{ section: "secrets" }}>
                  In Secrets
                  <ArrowUpRight aria-hidden />
                </Link>
              </Button>
            </span>
          )}
        </div>
        {typing && (
          <div role="group" aria-label={`${doing} ${named}`} className="flex flex-col gap-2 border-t border-dashed border-amber-600/30 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={inputId} className="sr-only">
                {`The value of ${named}`}
              </label>
              <ValueInput id={inputId} value={text} onChange={setText} onEnter={submit} placeholder={saved ? "Type a new one to replace it" : "Paste it here"} focus className="h-8 min-w-48 flex-1 bg-background" />
              <RunsOut name={named} day={day} onChange={setDay} />
              <Button type="button" size="sm" className="h-8" disabled={!text.trim() || keep.isPending} onClick={submit}>
                {keep.isPending ? "Saving…" : "Save in Secrets"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8"
                disabled={keep.isPending}
                onClick={() => {
                  keep.reset();
                  back();
                }}
              >
                Cancel
              </Button>
            </div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Lock className="size-3 shrink-0" aria-hidden />
              Goes to Secrets: kept encrypted, never shown again, and never written in settings.jsonc. {SECRET_USE_WORDS[use].description}
            </p>
            <Problem text={keep.isError ? errorMessage(keep.error) : null} />
          </div>
        )}
      </div>
      {wrong === "not saved yet" && !typing && <p className={cn("text-xs", missing ? "text-destructive" : "text-muted-foreground")}>Nothing is saved under {named} yet, so there's none to use.</p>}
      {tool && saved && !otherUse && needs.length > 0 && !typing && (
        <p className={cn("text-xs", KEY)}>
          Saved, but not in use yet: {tool.name} isn't connected. It still needs {listWords(needs)}, above.
        </p>
      )}
      {otherUse && <p className="text-xs text-destructive">{useMismatch(named, otherUse, { title, use })}</p>}
      {locked && !typing && <p className="text-xs text-destructive">{locked}</p>}
    </div>
  );
}
