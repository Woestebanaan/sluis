/**
 * One setting as a row of the Settings page (PLAN.md milestone 28), made from the list of
 * settings (core's settings-list.ts): its title as the control's label, and what it does. While
 * its value is from the file a coloured bar runs down its left side, as in VS Code's settings.
 * A gear beside the title opens what else there is to do with it: Reset setting, which takes
 * its line out so it goes back to the default or to what sluis found; Copy setting ID; Copy as
 * JSON, the line the file has for it or would have; and, where sluis can open the file, Show in
 * settings.jsonc with the line it's on.
 *
 * A row is short (2026-12-12, at my request: "a bit more compact", "a bit too verbose. Except
 * where it really matters"): of what a setting does it shows the first sentence, small, with
 * the rest behind "More"; its id isn't shown (the gear copies it, and the search finds it); and
 * a control that's short (a switch, a time, a pick from a list) sits beside the title. A row
 * that's `whole` shows all of what it does, as duplicate detection's do (setting.tsx).
 *
 * A row saves by itself, as VS Code's do: a switch or a choice at once, a text field when I
 * leave it or press Enter (Escape puts back what was there; emptied, its line is taken out),
 * and says "Saved." beside its gear after. Under the control: why the last change of it was
 * refused, else what's wrong with its line in the file, and before that what each variable it
 * names is now (PLAN.md M38): a text is shown and changed as it's written, `${variable:name}`. Changing a setting changes nothing in Jira or Azure
 * DevOps.
 *
 * The control follows from what the setting is (lib/setting-rows.ts): a switch, a choice, a
 * text, a list with commas between, or a time. A setting that takes a token or a key is no
 * field at all: it shows the secret it names, as a window on Secrets (secret-slot.tsx). A
 * setting that needs more gets its own control handed in (setting.tsx), built from the pieces here.
 */
import { sameValue, variablesNamedIn, type SettingId, type SettingsView } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { Braces, Copy, FileJson, RotateCcw, Settings } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { SecretSlot } from "@/components/secret-slot";
import type { TokenHelp } from "@/components/token-help";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { VariablesNow } from "@/components/variables-now";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSetting, useSettings } from "@/lib/queries";
import { briefOf, controlOf, jsonLineOf, listOfText, resetWords, settingOfId, textOf, titleParts, valueWords, writtenOf, type Choice } from "@/lib/setting-rows";

// ---------------------------------------------------------------------------
// The setting the address names: its row comes into view, marked for a moment
// ---------------------------------------------------------------------------

const MarkedSettingContext = createContext<string | undefined>(undefined);

/** Around the page's rows: the id of the setting the address names (?setting=), from a search result. */
export const MarkedSetting = MarkedSettingContext.Provider;

const MARKED_MS = 2_500;
const MARK = "rounded-md outline-offset-4 transition-[outline-color] data-[marked=true]:outline-2 data-[marked=true]:outline-ring";

/** For whatever shows a setting: `ref` on it scrolls it into view when the address names the setting, and `marked` is true for a moment then. */
export function useSettingMark<Element extends HTMLElement = HTMLDivElement>(id: SettingId): { ref: RefObject<Element | null>; marked: boolean } {
  const named = useContext(MarkedSettingContext);
  const router = useRouter();
  const ref = useRef<Element>(null);
  const [marked, setMarked] = useState(false);
  useEffect(() => {
    if (named !== id) return;
    const show = () => ref.current?.scrollIntoView({ block: "center" });
    show();
    // Once the new address has rendered, the router puts a page that was scrolled back where it
    // was (main.tsx, scrollRestoration), which is after this: the row comes into view again then.
    let stop = router.subscribe("onRendered", () => {
      stop();
      stop = () => {};
      show();
    });
    setMarked(true);
    const timer = setTimeout(() => {
      stop();
      setMarked(false);
    }, MARKED_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [named, id, router]);
  return { ref, marked };
}

// ---------------------------------------------------------------------------
// The row
// ---------------------------------------------------------------------------

/** What happens after a change went through, or didn't. */
interface After {
  onSuccess?: (view: SettingsView) => void;
  onError?: () => void;
}

/** What a row hands its control. */
export interface SettingControlProps {
  id: SettingId;
  /** The value as its line has it, with the variables it names by name; for a switch, a choice and a time, the value in use. */
  value: unknown;
  /** What's on its way, while a change of this setting is being saved. */
  pending: { value: unknown } | undefined;
  /** Whether its value is from the file: there's a line to take out. */
  changed: boolean;
  /** The id the row's label points at, the label's own, and the description's. */
  controlId: string;
  labelId: string;
  describedBy: string;
  /** The last change of it was refused. */
  invalid: boolean;
  /** Writes this value as the setting's line. */
  save: (value: unknown, after?: After) => void;
  /** Takes its line out of the file. */
  reset: (after?: After) => void;
  /** I started changing it: what the last change said no longer shows. */
  touched: () => void;
}

export type SettingControl = ComponentType<SettingControlProps>;

const DEFAULT_CONTROLS: Record<ReturnType<typeof controlOf>["kind"], SettingControl> = {
  secret: SecretSlot,
  switch: SwitchControl,
  choice: ChoiceControl,
  time: TextControl,
  text: TextControl,
  list: TextControl,
  other: InTheFile,
};

/** Whether a choice shows side by side with what the chosen one means (a few, each with its meaning), not as a list to pick from. */
const sideBySide = (choices: readonly Choice[]): boolean => choices.every((choice) => choice.meaning) && choices.length <= 3;

/**
 * `control`: the setting's own, in place of the one that follows from what it is. `whole`: all
 * of what it does shows, not its first sentence with the rest behind "More". `compact`: one line,
 * the control beside the title, and what it does only read out: for rows whose title says it all.
 * `help`: for a tool's token, what it is and how to get it, in place of what the setting does.
 */
export function SettingRow({ id, control, whole = false, compact = false, help }: { id: SettingId; control?: SettingControl | undefined; whole?: boolean; compact?: boolean; help?: TokenHelp | undefined }) {
  const setting = settingOfId(id);
  const state = useSetting(id);
  const change = useChangeSettings();
  const { ref, marked } = useSettingMark(id);
  const base = useId();
  const [controlId, labelId, describedBy] = [`${base}-control`, `${base}-label`, `${base}-description`];
  const shape = controlOf(id);
  const kind = shape.kind;
  const Control = control ?? DEFAULT_CONTROLS[kind];
  // A short control sits beside its words: a switch, a time, a pick from a list. Everything else under them.
  const beside = compact || (!control && (kind === "switch" || kind === "time" || (shape.kind === "choice" && !sideBySide(shape.choices))));
  // A line whose variable has no value isn't used, and is there to change or take out all the same.
  const changed = state.from === "file" || state.names;
  // A text that names a variable is shown and changed as it's written; a control that only shows one of a few shows what's in use.
  const value = kind === "switch" || kind === "choice" || kind === "time" ? state.value : state.written;
  const { first, rest } = briefOf(setting.description);
  const [more, setMore] = useState(false);

  const sending = change.isPending ? change.variables : undefined;
  const pending = sending?.set && Object.hasOwn(sending.set, id) ? { value: sending.set[id] } : sending?.reset?.includes(id) ? { value: state.withoutFile } : undefined;
  const refused = change.isError ? (change.error instanceof ApiError ? (change.error.fields[id] ?? change.error.message) : errorMessage(change.error)) : null;
  const send = (what: Parameters<typeof change.mutate>[0], after?: After) =>
    change.mutate(what, { ...(after?.onSuccess ? { onSuccess: after.onSuccess } : {}), ...(after?.onError ? { onError: after.onError } : {}) });

  const props: SettingControlProps = {
    id,
    value,
    pending,
    changed,
    controlId,
    labelId,
    describedBy,
    invalid: refused !== null,
    save: (value, after) => send({ set: { [id]: value } }, after),
    reset: (after) => send({ reset: [id] }, after),
    touched: () => change.reset(),
  };

  const { of, what } = titleParts(setting.title);

  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={labelId}
      data-setting={id}
      data-marked={marked}
      data-changed={changed}
      // Every row keeps the bar's room, so nothing moves when one changes.
      className={cn("relative flex scroll-mt-4 flex-col gap-1.5 pl-4", MARK)}
    >
      {/* The bar of a changed setting, as VS Code's settings have it. A box of its own, not the row's border: a border follows the row's rounded corners, and WebKit draws it round them. */}
      {changed && <span aria-hidden title="Changed: settings.jsonc has a line for it" className="absolute inset-y-0 left-0 w-2 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:rounded-full before:bg-sky-500" />}
      <div className={cn("flex flex-wrap justify-between gap-x-4 gap-y-1.5", compact ? "items-center" : "items-start")}>
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Label id={labelId} htmlFor={controlId} className="gap-1 text-sm font-medium">
              {/* The space is for the label's name as it's read out; the gap is what shows. */}
              {of && <span className="font-normal text-muted-foreground">{`${of}: `}</span>}
              {what}
            </Label>
            {/* The bar says it to the eye; this says it to a screen reader. */}
            {changed && <span className="sr-only">Changed</span>}
            {state.held && <Badge variant="outline">Waits for your yes</Badge>}
          </div>
          {compact ? (
            <p id={describedBy} className="sr-only">
              {setting.description}
            </p>
          ) : help ? (
            <div className="text-xs text-muted-foreground">
              <p id={describedBy} className="inline">
                {help.what}
              </p>{" "}
              <button
                type="button"
                aria-expanded={more}
                aria-label={`${more ? "Hide the steps" : "How to get it"}: ${setting.title}`}
                className="rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setMore(!more)}
              >
                {more ? "Hide the steps" : "How to get it"}
              </button>
              {more && <help.Steps />}
            </div>
          ) : whole || !rest ? (
            <p id={describedBy} className={cn("text-muted-foreground", whole ? "text-sm" : "text-xs")}>
              {setting.description}
            </p>
          ) : (
            <div className="text-xs text-muted-foreground">
              {/* All of it is the control's description, also while only its first sentence shows. */}
              <p id={describedBy} className="inline">
                {first}
                <span className={more ? undefined : "sr-only"}>{` ${rest}`}</span>
              </p>{" "}
              <button
                type="button"
                aria-expanded={more}
                aria-label={`${more ? "Less" : "More"} about ${setting.title}`}
                className="rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setMore(!more)}
              >
                {more ? "Less" : "More"}
              </button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {change.isSuccess && (
            <span role="status" className="text-xs text-muted-foreground">
              Saved.
            </span>
          )}
          {beside && <Control {...props} />}
          <RowMenu id={id} title={setting.title} value={state.written} changed={changed} withoutFile={state.withoutFile} busy={change.isPending} onReset={() => props.reset()} />
        </div>
      </div>
      {!beside && <Control {...props} />}
      {/* Not for the kinds of terminal (2026-12-19): the Variables page says what each is. */}
      {state.names && id !== "terminals.pods" && <VariablesNow names={variablesNamedIn(state.written)} />}
      {refused ? (
        <p role="alert" className="text-xs text-destructive">
          {refused}
        </p>
      ) : (
        state.problem && <p className="text-xs text-destructive">{state.problem}</p>
      )}
      {state.held && <p className="text-xs text-muted-foreground">{state.heldValue !== null && typeof state.heldValue === "object" ? "settings.jsonc has a change here" : `settings.jsonc says ${valueWords(id, state.heldValue)} here`}, which isn't used until you say so, above.</p>}
    </div>
  );
}

/**
 * The gear beside a setting's title: what else there is to do with it. Copying says "Copied" in
 * the gear's place for a moment; a file that didn't open says why under the gear.
 */
function RowMenu({ id, title, value, changed, withoutFile, busy, onReset }: { id: SettingId; title: string; value: unknown; changed: boolean; withoutFile: unknown; busy: boolean; onReset: () => void }) {
  const view = useSettings().data;
  const open = useMutation({ mutationFn: api.openSettingsFile });
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), 2_000);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => setSaid("Copied"),
      () => setSaid("Couldn't copy"),
    );
  };
  const line = view?.lineNumbers[id];
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        {said && (
          <span role="status" className="text-xs text-muted-foreground">
            {said}
          </span>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`More for ${title}`} title="More">
              <Settings />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-64">
            <DropdownMenuItem disabled={!changed || busy} title={changed ? resetWords(id, withoutFile) : "Nothing to reset: it has no line in settings.jsonc"} onSelect={onReset}>
              <RotateCcw />
              Reset setting
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(id)}>
              <Copy />
              Copy setting ID
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(jsonLineOf(id, value))}>
              <Braces />
              Copy as JSON
            </DropdownMenuItem>
            {view?.canOpen && (
              <DropdownMenuItem disabled={open.isPending} onSelect={() => open.mutate()}>
                <FileJson />
                Show in settings.jsonc
                {line !== undefined && <DropdownMenuShortcut className="tracking-normal">line {line}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open.isError && (
        <p role="alert" className="max-w-64 text-right text-xs text-destructive">
          {errorMessage(open.error)}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The controls
// ---------------------------------------------------------------------------

function SwitchControl({ value, pending, controlId, describedBy, save }: SettingControlProps) {
  return <Switch id={controlId} aria-describedby={describedBy} checked={(pending ? pending.value : value) === true} onCheckedChange={(on) => save(on)} />;
}

/** One of a few values: side by side with what the chosen one means when the list says what each means, a list to pick from otherwise. */
function ChoiceControl({ id, value, pending, controlId, labelId, describedBy, invalid, save }: SettingControlProps) {
  const control = controlOf(id);
  const choices: Choice[] = control.kind === "choice" ? control.choices : [];
  const shown = String(pending ? pending.value : value);
  const pick = (next: string) => {
    const choice = choices.find((one) => String(one.value) === next);
    if (choice && next !== shown) save(choice.value);
  };
  if (sideBySide(choices)) {
    return (
      <div className="flex flex-col gap-1.5">
        <ToggleGroup type="single" variant="outline" size="sm" value={shown} aria-labelledby={labelId} aria-describedby={describedBy} className="self-start" onValueChange={pick}>
          {choices.map((choice) => (
            <ToggleGroupItem key={choice.value} value={String(choice.value)} className="px-3">
              {choice.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{choices.find((choice) => String(choice.value) === shown)?.meaning}</p>
      </div>
    );
  }
  return (
    <Select value={shown} onValueChange={pick}>
      <SelectTrigger id={controlId} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined} className="w-full sm:w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={String(choice.value)}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * A field's text while I type in it: it follows what's saved, unless I'm changing it, so what
 * the page reads again (the file changed in an editor, say) never writes over what I typed.
 */
export function useDraftText(stored: string) {
  const [text, setText] = useState(stored);
  const [dirty, setDirty] = useState(false);
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    if (!dirty) setText(stored);
  }
  return {
    text,
    dirty,
    type: (next: string) => {
      setText(next);
      setDirty(true);
    },
    /** What's saved shows again: after a save, or when I gave up on what I typed. */
    settle: (saved: string) => {
      setText(saved);
      setDirty(false);
    },
  };
}

/** A field's keys: Enter saves, Escape puts back what was there. */
export function draftKeys(commit: () => void, giveUp: () => void) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") commit();
    if (event.key === "Escape") giveUp();
  };
}

/**
 * A text, a list of texts with commas between, or a time. Saved when I leave the field or press
 * Enter, if it's another value than what's saved; Escape puts back what was there. Emptied, the
 * setting's line is taken out, so it's the default again, what sluis found, or not set.
 */
export function TextControl({ id, value, changed, controlId, describedBy, invalid, save, reset, touched, placeholder, className }: SettingControlProps & { placeholder?: string; className?: string }) {
  const kind = controlOf(id).kind;
  const stored = textOf(value);
  const draft = useDraftText(stored);
  // What was refused isn't sent again as it is.
  const [refusedText, setRefusedText] = useState<string | null>(null);
  const example = settingOfId(id).examples?.[0];

  const commit = () => {
    if (!draft.dirty || draft.text === refusedText) return;
    const typed = draft.text.trim();
    const next = kind === "list" ? listOfText(typed) : typed;
    const after: After = { onSuccess: (view) => draft.settle(textOf(writtenOf(view, id))), onError: () => setRefusedText(draft.text) };
    if (typed === "" || (Array.isArray(next) && next.length === 0)) {
      // Nothing to take out when the file has no line for it: what counts shows again.
      if (changed) reset(after);
      else draft.settle(stored);
    } else if (kind === "list" ? sameValue(next, value) : next === stored) {
      draft.settle(stored);
    } else {
      save(next, after);
    }
  };
  const giveUp = () => {
    draft.settle(stored);
    setRefusedText(null);
    touched();
  };

  return (
    <Input
      id={controlId}
      type={kind === "time" ? "time" : "text"}
      value={draft.text}
      placeholder={placeholder ?? (example === undefined ? undefined : textOf(example))}
      aria-describedby={describedBy}
      aria-invalid={invalid ? true : undefined}
      autoComplete="off"
      spellCheck={false}
      className={cn("md:text-sm", kind === "time" && "w-32", className)}
      onChange={(event) => {
        if (!draft.dirty) touched();
        setRefusedText(null);
        draft.type(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={draftKeys(commit, giveUp)}
    />
  );
}

const linkClass = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Settings, Secrets: where a token or a key itself is saved. `secret`: one not saved yet, whose Add opens there, ready for its value. */
export function SecretsLink({ children, secret }: { children: ReactNode; secret?: string }) {
  return (
    <Link to="/settings" search={secret ? { section: "secrets", secret } : { section: "secrets" }} className={linkClass}>
      {children}
    </Link>
  );
}

/** A setting this page has no control for: what it holds, and where to change it. */
function InTheFile({ id, value }: SettingControlProps) {
  return <p className="text-sm text-muted-foreground">Now: {valueWords(id, value)}. This one is changed in settings.jsonc itself.</p>;
}
