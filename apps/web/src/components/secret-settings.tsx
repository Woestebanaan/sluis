/**
 * Settings › Secrets (PLAN.md milestone 28): the tokens and keys sluis keeps, each under a name
 * (/api/secrets). They aren't settings, and the page keeps them apart: Secrets is in the page's
 * menu under the line, with Variables and About, and it's a table where the settings are rows. A
 * setting says which secret it uses by its name, `${secret:jira.read}`, so no setting and no
 * file ever holds a token. The table has every saved secret, and every name a setting uses that
 * has nothing saved yet, so what's missing is added where it shows; each says which settings
 * use it, as ways back to them.
 *
 * The page never has a saved value: it knows only that there is one, what it's for and which
 * settings use it. A secret is for reading (the sync and the models may open it) or for changing
 * (only a change I make myself does); one that a setting names is saved for what that setting
 * needs. Which secret a connection's token or a model's key is, is a setting of its own, on
 * Connections and on AI, whose row is a window on the secret here (secret-slot.tsx).
 *
 * A token runs out on a day, and that day is the secret's own: it's given when the secret is
 * saved and changed here by itself, and the banner and the daily check warn before it comes.
 * A secret that wants looking at (lib/secret-rows.ts) says why under its row.
 *
 * A kind of terminal names its secrets too, and takes one of either use: a name it uses that has
 * nothing saved shows in the table like a setting's. A link to a missing secret, under a kind,
 * brings the address `secret=`: that secret's Add opens with the cursor in its value, or New
 * secret with its name filled in when the table hasn't the name.
 */
import { SECRET_USE_WORDS, secretNameSchema, secretReference, settingSection, type SecretsView, type SecretUse, type SecretView, type SettingId } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, KeyRound, Lock, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { DatePicker } from "@/components/date-picker";
import { Problem } from "@/components/item-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { dateTime, dayDate, dayKey, errorMessage, shortDay } from "@/lib/format";
import { queryKeys, useSecrets, useSettings } from "@/lib/queries";
import { secretsToMind, soonWords, type SecretToMind } from "@/lib/secret-rows";
import { isOfNoConnection, valuesOf } from "@/lib/setting-rows";
import { sectionOf, settingsSearch } from "@/lib/settings-sections";

export const NO_KEY = "Can't be saved here: sluis has no key to seal it with. Start sluis again.";
const USES: readonly SecretUse[] = ["read", "write"];

/** The table's head, the variables' too: a tint that nothing shows through, since its last cell stays put while the others scroll under it. */
export const HEAD = "bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";

/** The colour of a key, as in the settings' list (secret-slot.tsx). */
const KEY = "text-amber-700 dark:text-amber-400";

/** "Jira: read token" and "Chat model: key" as one phrase: the settings that name a secret, or a variable. */
export const titles = (named: { usedBy: readonly { title: string }[] }): string => new Intl.ListFormat("en", { type: "conjunction" }).format(named.usedBy.map((by) => by.title));

/** Shows the list the api answered with, and lets what depends on a secret follow: the settings that name one, what the app can change, and the banner about a token's day. */
export function useShowSecrets(): (view: SecretsView) => void {
  const client = useQueryClient();
  return (view) => {
    client.setQueryData(queryKeys.secrets, view);
    void client.invalidateQueries({ queryKey: queryKeys.settings, exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.meta });
  };
}

/**
 * The secret the address asks to add (`secret=`), and what takes it out of the address once its
 * Add has opened, so going back or reloading doesn't open it again.
 */
function useSecretAsked(): { name: string | undefined; done: () => void } {
  const name = useSearch({ from: "/_site/settings", select: (search) => search.secret });
  const router = useRouter();
  return { name, done: () => void router.navigate({ to: "/settings", search: (previous) => ({ ...previous, secret: undefined }), replace: true, resetScroll: false }) };
}

/** A value's field. It isn't a password of this site: no manager should offer one, or offer to keep it. */
export function ValueInput({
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
 * the button's name. Clear in the calendar takes the day away. `inTable`: under the table's
 * own "Runs out", so the button is the day alone, in few words, and says how near it is once
 * it's near.
 */
export function RunsOut({ name, day, onChange, disabled, inTable }: { name: string; day: string | null; onChange: (day: string | null) => void; disabled?: boolean; inTable?: boolean }) {
  const soon = inTable ? soonWords(day, new Date()) : undefined;
  return (
    <DatePicker label={`${name} runs out on`} value={day ?? ""} onChange={(next) => onChange(next || null)}>
      <Button
        type="button"
        variant={inTable ? "ghost" : "outline"}
        size="sm"
        className={cn("font-normal", inTable && "-ml-2.5 h-7", inTable && !day && "text-muted-foreground", soon && "font-medium text-destructive hover:text-destructive")}
        disabled={disabled}
        aria-label={`${name} runs out: ${day ? dayDate(day) : "no day given"}`}
      >
        {soon ? <TriangleAlert aria-hidden /> : !inTable && <CalendarDays className="text-muted-foreground" />}
        {inTable ? (day ? `${shortDay(day, Date.now())}${soon ? `, ${soon}` : ""}` : "No day given") : day ? `Runs out ${dayDate(day)}` : "Runs out on…"}
      </Button>
    </DatePicker>
  );
}

const COLUMNS = 6;

/**
 * A secret in the table: its row, and under it, when there's something to say or to do, what's
 * wrong and the value being typed or the removal being asked about. The two are a group of rows
 * named after the secret, so what's under the row belongs to it for a screen reader too.
 */
function SecretRows({ secret, canSave, mind, asked, onAsked }: { secret: SecretView; canSave: SecretsView["canSave"]; mind: SecretToMind | undefined; asked: boolean; onAsked: () => void }) {
  const show = useShowSecrets();
  const settings = useSettings().data;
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
  // The address asked for this one, from a link to it: its Add opens, unless it's saved by now or can't be.
  useEffect(() => {
    if (!asked) return;
    if (!secret.saved && locked === undefined) {
      setDay(secret.expiresAt);
      setMode("typing");
    }
    onAsked();
    // Once, when asked: the rest is read as it is then.
  }, [asked]);
  const submit = () => {
    if (text.trim() && !save.isPending) save.mutate({ name: secret.name, use: secret.use, value: text.trim(), expiresAt: day });
  };
  // What's wrong, once: the api's own word about it and a setting, else that nothing is read without it. A day that's near is in its own column.
  const wrong = secret.problem ?? (mind?.about === "missing" ? mind.why : null);
  const more = wrong !== null || saveDay.isError || mode !== "shown" || (locked !== undefined && !secret.saved);

  return (
    <TableBody aria-label={secret.name} className="border-b last:border-b-0 [&_tr]:border-0 [&_tr]:hover:bg-transparent">
      <TableRow>
        <TableCell className="pl-3">
          <div className="flex items-center gap-2" title={`A setting names it as ${secretReference(secret.name)}, in settings.jsonc too`}>
            <KeyRound className={cn("size-3.5 shrink-0", KEY)} aria-hidden />
            <span className="font-mono font-medium">{secret.name}</span>
          </div>
        </TableCell>
        <TableCell>
          <Badge variant="outline" title={use.description}>
            {use.label}
          </Badge>
        </TableCell>
        <TableCell className="text-muted-foreground">
          {secret.saved ? (
            <span title={secret.savedAt ? `Saved ${dateTime(secret.savedAt)}` : undefined}>{secret.savedAt ? shortDay(dayKey(secret.savedAt), Date.now()) : "Saved"}</span>
          ) : (
            <Badge variant={mind?.about === "missing" ? "destructive" : "outline"}>Not saved</Badge>
          )}
        </TableCell>
        <TableCell>{secret.saved && <RunsOut inTable name={secret.name} day={secret.expiresAt} disabled={saveDay.isPending} onChange={(next) => saveDay.mutate(next)} />}</TableCell>
        <TableCell className="whitespace-normal">
          {secret.usedBy.length > 0 ? (
            <ul aria-label={`Settings that use ${secret.name}`} className="flex flex-col gap-0.5">
              {secret.usedBy.map((by) => (
                <li key={`${by.id} ${by.title}`}>
                  {settingSection(by.id) !== undefined && !isOfNoConnection(by.id, settings) ? (
                    <Link
                      to="/settings"
                      search={settingsSearch(sectionOf(by.id as SettingId), by.id as SettingId)}
                      className="rounded-sm underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {by.title}
                    </Link>
                  ) : (
                    by.title
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">No setting uses it</span>
          )}
        </TableCell>
        {/* Stays in sight when the table is wider than its room and scrolls sideways. */}
        <TableCell className="sticky right-0 bg-background pr-3">
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              size="sm"
              variant={secret.saved || mind?.about !== "missing" ? "outline" : "default"}
              className="h-7"
              disabled={locked !== undefined || mode !== "shown"}
              title={locked}
              aria-label={`${secret.saved ? "Replace" : "Add"} ${secret.name}`}
              onClick={() => {
                setDay(secret.expiresAt);
                setMode("typing");
              }}
            >
              {secret.saved ? "Replace" : "Add"}
            </Button>
            {secret.saved ? (
              <Button type="button" size="icon-sm" variant="ghost" className="size-7 text-destructive hover:text-destructive" disabled={mode !== "shown"} aria-label={`Remove ${secret.name}`} title="Remove" onClick={() => setMode("removing")}>
                <Trash2 />
              </Button>
            ) : (
              // The room of the button a saved one has, so the columns line up.
              <span className="size-7" aria-hidden />
            )}
          </div>
        </TableCell>
      </TableRow>
      {more && (
        <TableRow>
          <TableCell colSpan={COLUMNS} className="px-3 pt-0 whitespace-normal">
            <div className="flex flex-col gap-2 pl-5.5">
              <Problem text={wrong} />
              <Problem text={saveDay.isError ? errorMessage(saveDay.error) : null} />
              {locked && mode === "shown" && !secret.saved && <p className="text-xs text-destructive">{locked}</p>}
              {mode === "typing" && (
                <div role="group" aria-label={`${secret.saved ? "Replace" : "Add"} ${secret.name}`} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor={inputId} className="sr-only">
                      {`The value of ${secret.name}`}
                    </label>
                    <ValueInput id={inputId} value={text} onChange={setText} onEnter={submit} placeholder={secret.saved ? "Type a new one to replace it" : "Paste it here"} focus className="h-8 min-w-48 flex-1" />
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
            </div>
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  );
}

/** A secret under a name of my own, for a setting to name: the form in the dialog New secret opens. `onSaved`: it's in the table now. */
function NewSecret({ view, named, onSaved }: { view: SecretsView; named?: string | undefined; onSaved: () => void }) {
  const show = useShowSecrets();
  const [name, setName] = useState(named ?? "");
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
      onSaved();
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
        ? "There's a secret with this name already. Replace it in the table."
        : there
          ? "This name is in the table already, waiting for its value. Add it there."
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
    <div className="flex flex-col gap-4">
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
        <ValueInput id={valueId} value={value} onChange={change(setValue)} onEnter={submit} placeholder="Paste it here" describedBy={`${valueId}-hint`} focus={named !== undefined} />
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
          <Button type="button" size="sm" disabled={!ready} onClick={submit}>
            {save.isPending ? "Saving…" : "Add secret"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * New secret, beside the section's title: opens the form, which closes once its secret is in the
 * table. Opens by itself, with the name filled in, when the address asks for a secret the table
 * hasn't, once the list is read anew.
 */
export function NewSecretButton() {
  const secrets = useSecrets();
  const view = secrets.data;
  const [open, setOpen] = useState(false);
  const [named, setNamed] = useState<string>();
  const asked = useSecretAsked();
  useEffect(() => {
    if (!view || secrets.isFetching || !asked.name || view.secrets.some((secret) => secret.name === asked.name)) return;
    setNamed(asked.name);
    setOpen(true);
    asked.done();
  }, [view, secrets.isFetching, asked.name]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setNamed(undefined);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" disabled={!view}>
          <Plus />
          New secret
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>A new secret</DialogTitle>
          <DialogDescription>Under a name of your own, for a setting to name. Nothing uses it until a setting does.</DialogDescription>
        </DialogHeader>
        {view && (
          <NewSecret
            view={view}
            named={named}
            onSaved={() => {
              setOpen(false);
              setNamed(undefined);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SecretSettings() {
  const query = useSecrets();
  const values = valuesOf(useSettings().data);
  const asked = useSecretAsked();
  if (query.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (query.isError) return <Problem text={errorMessage(query.error, "Couldn't read the secrets.")} />;
  const view = query.data;
  const mind = new Map(secretsToMind(values, view.secrets, new Date()).map((secret) => [secret.name, secret]));
  return (
    <div className="flex flex-col gap-4">
      <aside aria-label="Kept apart from your settings" className="flex items-start gap-3 rounded-lg border border-dashed border-amber-600/50 bg-amber-500/5 p-3">
        <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15", KEY)}>
          <Lock className="size-4" />
        </span>
        <div className="flex flex-col gap-0.5 text-sm">
          <span className="font-medium">Kept apart from your settings</span>
          <span className="text-muted-foreground">
            Tokens and keys are encrypted in sluis's own database, with a key that isn't in it. None is ever written in settings.jsonc, shown again, or handed to the AI. A setting only names one, as{" "}
            <code className="rounded bg-background px-1 py-0.5 font-mono text-xs">{secretReference("name")}</code>.
          </span>
        </div>
      </aside>
      <div className="overflow-hidden rounded-lg border">
        <Table aria-label="Secrets">
          <TableHeader>
            <TableRow className={cn(HEAD, "hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]")}>
              <TableHead className="pl-3">Name</TableHead>
              <TableHead>Opened for</TableHead>
              <TableHead>Saved</TableHead>
              <TableHead>Runs out</TableHead>
              <TableHead>Used by</TableHead>
              <TableHead className={cn("sticky right-0", HEAD)}>
                <span className="sr-only">What to do with it</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {view.secrets.map((secret) => (
            <SecretRows key={secret.name} secret={secret} canSave={view.canSave} mind={mind.get(secret.name)} asked={!query.isFetching && secret.name === asked.name} onAsked={asked.done} />
          ))}
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Reading: the sync and the models may open it. Changing: only a change you make yourself in this window does, never a background job or the AI.
      </p>
    </div>
  );
}
