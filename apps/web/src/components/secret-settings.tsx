/**
 * Settings › Secrets (PLAN.md milestone 28): the tokens and keys sluis keeps, each under a name
 * (/api/secrets). A setting says which one it uses by that name, `${secret:jira.read}`, so no
 * setting and no file ever holds a token. The list has every saved secret, and every name a
 * setting uses that has nothing saved yet, so what's missing is added where it shows.
 *
 * The page never has a saved value: it knows only that there is one, what it's for and which
 * settings use it. A secret is for reading (the sync and the models may open it) or for changing
 * (only a change I make myself does); one that a setting names is saved for what that setting
 * needs. Which secret a connection's token or a model's key is, is a setting of its own, on
 * Connections and on AI, that picks among the names listed here.
 *
 * A token runs out on a day, and that day is the secret's own: it's given when the secret is
 * saved and changed here by itself, and the banner and the daily check warn before it comes.
 */
import { SECRET_USE_WORDS, secretNameSchema, secretReference, type SecretsView, type SecretUse, type SecretView } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { CalendarDays } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { DatePicker } from "@/components/date-picker";
import { Problem } from "@/components/item-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { dateTime, dayDate, errorMessage } from "@/lib/format";
import { queryKeys, useSecrets } from "@/lib/queries";

const NO_KEY = "Can't be saved here: sluis has no key to seal it with. Start sluis again.";
const USES: readonly SecretUse[] = ["read", "write"];

/** "Jira: read token" and "Chat model: key" as one phrase. */
const titles = (secret: SecretView): string => new Intl.ListFormat("en", { type: "conjunction" }).format(secret.usedBy.map((by) => by.title));

/** Shows the list the api answered with, and lets what depends on a secret follow: the settings that name one, what the app can change, and the banner about a token's day. */
function useShowSecrets(): (view: SecretsView) => void {
  const client = useQueryClient();
  return (view) => {
    client.setQueryData(queryKeys.secrets, view);
    void client.invalidateQueries({ queryKey: queryKeys.settings, exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.meta });
  };
}

/** A value's field. It isn't a password of this site: no manager should offer one, or offer to keep it. */
function ValueInput({
  id,
  value,
  onChange,
  onEnter,
  placeholder,
  describedBy,
  focus,
  className,
}: {
  id: string;
  value: string;
  onChange: (text: string) => void;
  onEnter: () => void;
  placeholder: string;
  describedBy?: string | undefined;
  /** Takes the cursor as it shows. */
  focus?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <Input
      ref={ref}
      id={id}
      type="password"
      value={value}
      placeholder={placeholder}
      aria-describedby={describedBy}
      autoComplete="off"
      data-1p-ignore
      data-lpignore="true"
      spellCheck={false}
      className={cn("md:text-sm", className)}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Enter") onEnter();
      }}
    />
  );
}

/**
 * The day a secret runs out, to see and to pick from a calendar. `name`: whose day it is, for
 * the button's name. Clear in the calendar takes the day away.
 */
function RunsOut({ name, day, onChange, disabled }: { name: string; day: string | null; onChange: (day: string | null) => void; disabled?: boolean }) {
  return (
    <DatePicker label={`${name} runs out on`} value={day ?? ""} onChange={(next) => onChange(next || null)}>
      <Button type="button" variant="outline" size="sm" className="font-normal" disabled={disabled} aria-label={`${name} runs out: ${day ? dayDate(day) : "no day given"}`}>
        <CalendarDays className="text-muted-foreground" />
        {day ? `Runs out ${dayDate(day)}` : "Runs out on…"}
      </Button>
    </DatePicker>
  );
}

function SecretRow({ secret, canSave }: { secret: SecretView; canSave: SecretsView["canSave"] }) {
  const show = useShowSecrets();
  const [mode, setMode] = useState<"shown" | "typing" | "removing">("shown");
  const [text, setText] = useState("");
  // The day that goes with a value I'm typing: the one it has, until I pick another.
  const [day, setDay] = useState(secret.expiresAt);
  const inputId = useId();
  const back = () => {
    setMode("shown");
    setText("");
  };
  const saveDay = useMutation({ mutationFn: (expiresAt: string | null) => api.saveSecretDay(secret.name, { expiresAt }), onSuccess: show });
  const save = useMutation({
    mutationFn: api.saveSecret,
    onSuccess: (view) => {
      show(view);
      back();
    },
  });
  const remove = useMutation({
    mutationFn: api.removeSecret,
    onSuccess: (view) => {
      show(view);
      back();
    },
  });
  const locked = canSave[secret.use] ? undefined : NO_KEY;
  const use = SECRET_USE_WORDS[secret.use];
  const submit = () => {
    if (text.trim() && !save.isPending) save.mutate({ name: secret.name, use: secret.use, value: text.trim(), expiresAt: day });
  };

  return (
    <li aria-label={secret.name} className="flex flex-col gap-2 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium break-all">{secret.name}</span>
            <Badge variant={secret.saved ? "secondary" : "outline"}>{secret.saved ? "Saved" : "Not saved"}</Badge>
            <Badge variant="outline" title={use.description}>
              {use.label}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {secret.usedBy.length > 0 ? `Used by ${titles(secret)}.` : "No setting uses it."}
            {secret.savedAt ? ` Saved ${dateTime(secret.savedAt)}.` : ""}
          </p>
          <p className="text-xs text-muted-foreground">
            A setting names it as <code className="rounded bg-muted px-1 py-0.5 font-mono">{secretReference(secret.name)}</code>
          </p>
        </div>
        {mode === "shown" && (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {secret.saved && <RunsOut name={secret.name} day={secret.expiresAt} disabled={saveDay.isPending} onChange={(next) => saveDay.mutate(next)} />}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked !== undefined}
              title={locked}
              aria-label={`${secret.saved ? "Replace" : "Add"} ${secret.name}`}
              onClick={() => {
                setDay(secret.expiresAt);
                setMode("typing");
              }}
            >
              {secret.saved ? "Replace" : "Add"}
            </Button>
            {secret.saved && (
              <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Remove ${secret.name}`} onClick={() => setMode("removing")}>
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      <Problem text={secret.problem ?? null} />
      <Problem text={saveDay.isError ? errorMessage(saveDay.error) : null} />
      {locked && mode === "shown" && <p className="text-xs text-destructive">{locked}</p>}
      {mode === "typing" && (
        <div role="group" aria-label={`${secret.saved ? "Replace" : "Add"} ${secret.name}`} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={inputId} className="sr-only">
              {`The value of ${secret.name}`}
            </label>
            <ValueInput id={inputId} value={text} onChange={setText} onEnter={submit} placeholder={secret.saved ? "Type a new one to replace it" : "Paste it here"} focus className="min-w-48 flex-1" />
            <RunsOut name={secret.name} day={day} onChange={setDay} />
            <Button type="button" size="sm" disabled={!text.trim() || save.isPending} onClick={submit}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                back();
              }}
            >
              Cancel
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Kept encrypted, and never shown again. {use.description} Give the day it runs out when you know it: sluis warns you before.</p>
          <Problem text={save.isError ? errorMessage(save.error) : null} />
        </div>
      )}
      {mode === "removing" && (
        <div role="group" aria-label={`Remove ${secret.name}?`} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{secret.usedBy.length > 0 ? `Remove ${secret.name}? ${titles(secret)} ${secret.usedBy.length === 1 ? "has" : "have"} none after that.` : `Remove ${secret.name}?`}</span>
            <Button type="button" size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(secret.name)}>
              {remove.isPending ? "Removing…" : "Remove"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => {
                remove.reset();
                back();
              }}
            >
              Keep
            </Button>
          </div>
          <Problem text={remove.isError ? errorMessage(remove.error) : null} />
        </div>
      )}
    </li>
  );
}

/** A secret under a name of my own, for a setting to name. */
function NewSecret({ view }: { view: SecretsView }) {
  const show = useShowSecrets();
  const [name, setName] = useState("");
  const [use, setUse] = useState<SecretUse>("read");
  const [value, setValue] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const forId = useId();
  const nameId = useId();
  const valueId = useId();
  const save = useMutation({
    mutationFn: api.saveSecret,
    onSuccess: (saved) => {
      show(saved);
      setName("");
      setValue("");
      setUse("read");
      setDay(null);
    },
  });
  const typed = name.trim();
  const checked = secretNameSchema.safeParse(typed);
  const there = view.secrets.find((secret) => secret.name === typed);
  const invalid = !typed
    ? undefined
    : !checked.success
      ? checked.error.issues[0]?.message
      : there?.saved
        ? "There's a secret with this name already. Replace it in the list above."
        : there
          ? "A setting uses this name already. Add it in the list above."
          : undefined;
  const locked = view.canSave[use] ? undefined : NO_KEY;
  const ready = typed !== "" && invalid === undefined && value.trim() !== "" && locked === undefined && !save.isPending;
  const submit = () => {
    if (ready) save.mutate({ name: typed, use, value: value.trim(), expiresAt: day });
  };
  const change = <T,>(set: (next: T) => void) => (next: T) => {
    save.reset();
    set(next);
  };

  return (
    <section aria-label="A new secret" className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">A new secret</h3>
        <p className="text-sm text-muted-foreground">Under a name of your own, for a setting to name. Nothing uses it until a setting does.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          placeholder="work.jira"
          aria-describedby={`${nameId}-hint`}
          aria-invalid={invalid ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          className="md:text-sm"
          onChange={(event) => change(setName)(event.target.value)}
        />
        <p id={`${nameId}-hint`} className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>
          {invalid ?? `Letters, digits, dots, dashes and underscores. A setting names it as ${secretReference(typed && checked.success ? typed : "name")}.`}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <span id={forId} className="text-sm leading-none font-medium">
          What it's for
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={use}
          aria-labelledby={forId}
          className="self-start"
          onValueChange={(next) => {
            if (next === "read" || next === "write") change(setUse)(next);
          }}
        >
          {USES.map((option) => (
            <ToggleGroupItem key={option} value={option} className="px-3">
              {SECRET_USE_WORDS[option].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className={locked ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{locked ?? SECRET_USE_WORDS[use].description}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={valueId}>Value</Label>
        <ValueInput id={valueId} value={value} onChange={change(setValue)} onEnter={submit} placeholder="Paste it here" describedBy={`${valueId}-hint`} />
        <p id={`${valueId}-hint`} className="text-xs text-muted-foreground">
          Kept encrypted, and never shown again.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm leading-none font-medium">The day it runs out</span>
        <div>
          <RunsOut name="The new secret" day={day} onChange={change(setDay)} />
        </div>
        <p className="text-xs text-muted-foreground">For a token that runs out: sluis warns you before the day comes. Leave it when it doesn't, or you don't know.</p>
      </div>
      <div className="flex flex-col gap-2">
        <Problem text={save.isError ? errorMessage(save.error) : null} />
        <div className="flex items-center justify-end gap-2">
          {save.isSuccess && !typed && !value && (
            <span role="status" className="text-xs text-muted-foreground">
              Saved.
            </span>
          )}
          <Button type="button" size="sm" disabled={!ready} onClick={submit}>
            {save.isPending ? "Saving…" : "Add secret"}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function SecretSettings() {
  const query = useSecrets();
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error, "Couldn't read the secrets.")} />;
  const view = query.data;
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Secrets" className="flex flex-col divide-y rounded-lg border">
        {view.secrets.map((secret) => (
          <SecretRow key={secret.name} secret={secret} canSave={view.canSave} />
        ))}
      </ul>
      <NewSecret view={view} />
    </div>
  );
}
