/**
 * One setting as a row of the Settings page (PLAN.md milestone 28), made from the list of
 * settings (core's settings-list.ts): its title as the control's label, what it does, its id as
 * settings.jsonc has it, a "Changed" mark while its value is from the file, and Reset then, which
 * takes its line out so it goes back to the default or to what sluis found.
 *
 * A row saves by itself, as VS Code's do: a switch or a choice at once, a text field when I
 * leave it or press Enter (Escape puts back what was there; emptied, its line is taken out),
 * and says "Saved." after. Under the control: why the last change of it was refused, else
 * what's wrong with its line in the file. Changing a setting changes nothing in Jira or Azure
 * DevOps.
 *
 * The control follows from what the setting is (lib/setting-rows.ts): a switch, a choice, a
 * text, a list with commas between, a time, or one of the saved secrets, by name, for a setting
 * that takes a token or a key. A setting that needs more gets its own control handed in
 * (setting.tsx), built from the pieces here.
 */
import { SECRET_USE_WORDS, secretNameOf, secretReference, sameValue, useMismatch, type SettingId, type SettingsView } from "@planner/core";
import { Link, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { RotateCcw } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSecrets, useSetting } from "@/lib/queries";
import { controlOf, listOfText, resetWords, settingOfId, textOf, valueWords, type Choice } from "@/lib/setting-rows";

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
  /** The value in use. */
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
  secret: SecretControl,
  switch: SwitchControl,
  choice: ChoiceControl,
  time: TextControl,
  text: TextControl,
  list: TextControl,
  other: InTheFile,
};

/** `control`: the setting's own, in place of the one that follows from what it is. */
export function SettingRow({ id, control }: { id: SettingId; control?: SettingControl | undefined }) {
  const setting = settingOfId(id);
  const state = useSetting(id);
  const change = useChangeSettings();
  const { ref, marked } = useSettingMark(id);
  const base = useId();
  const [controlId, labelId, describedBy] = [`${base}-control`, `${base}-label`, `${base}-description`];
  const kind = controlOf(id).kind;
  const Control = control ?? DEFAULT_CONTROLS[kind];
  // A switch sits beside its words; everything else under them.
  const beside = !control && kind === "switch";
  const changed = state.from === "file";

  const sending = change.isPending ? change.variables : undefined;
  const pending = sending?.set && Object.hasOwn(sending.set, id) ? { value: sending.set[id] } : sending?.reset?.includes(id) ? { value: state.withoutFile } : undefined;
  const refused = change.isError ? (change.error instanceof ApiError ? (change.error.fields[id] ?? change.error.message) : errorMessage(change.error)) : null;
  const send = (what: Parameters<typeof change.mutate>[0], after?: After) =>
    change.mutate(what, { ...(after?.onSuccess ? { onSuccess: after.onSuccess } : {}), ...(after?.onError ? { onError: after.onError } : {}) });

  const props: SettingControlProps = {
    id,
    value: state.value,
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

  return (
    <div ref={ref} role="group" aria-labelledby={labelId} data-setting={id} data-marked={marked} className={cn("flex scroll-mt-4 flex-col gap-2", MARK)}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Label id={labelId} htmlFor={controlId} className="text-sm font-medium">
              {setting.title}
            </Label>
            {changed && <Badge variant="secondary">Changed</Badge>}
            {state.held && <Badge variant="outline">Waits for your yes</Badge>}
          </div>
          <p id={describedBy} className="text-sm text-muted-foreground">
            {setting.description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {changed && (
            <Button type="button" variant="ghost" size="sm" className="h-7 text-muted-foreground" disabled={change.isPending} aria-label={`Reset ${setting.title}`} title={resetWords(id, state.withoutFile)} onClick={() => props.reset()}>
              <RotateCcw />
              Reset
            </Button>
          )}
          {beside && <Control {...props} />}
        </div>
      </div>
      {!beside && <Control {...props} />}
      {refused ? (
        <p role="alert" className="text-xs text-destructive">
          {refused}
        </p>
      ) : (
        state.problem && <p className="text-xs text-destructive">{state.problem}</p>
      )}
      {state.held && <p className="text-xs text-muted-foreground">settings.jsonc says {valueWords(id, state.heldValue)} here, which isn't used until you say so, above.</p>}
      <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <code className="font-mono">{id}</code>
        {change.isSuccess && <span role="status">Saved.</span>}
      </p>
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
  if (choices.every((choice) => choice.meaning) && choices.length <= 3) {
    return (
      <div className="flex flex-col gap-1.5">
        <ToggleGroup type="single" variant="outline" size="sm" value={shown} aria-labelledby={labelId} aria-describedby={describedBy} className="self-start" onValueChange={pick}>
          {choices.map((choice) => (
            <ToggleGroupItem key={choice.value} value={String(choice.value)} className="px-3">
              {choice.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-sm text-muted-foreground">{choices.find((choice) => String(choice.value) === shown)?.meaning}</p>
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
    const after: After = { onSuccess: (view) => draft.settle(textOf(view.values[id])), onError: () => setRefusedText(draft.text) };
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

/** Settings, Secrets: where a token or a key itself is saved. */
export function SecretsLink({ children }: { children: ReactNode }) {
  return (
    <Link to="/settings" search={{ section: "secrets" }} className={linkClass}>
      {children}
    </Link>
  );
}

/**
 * A setting that takes a token or a key: it names one of the saved secrets, and never holds the
 * value itself. The choice is among the secrets saved for the use it needs; the one it names
 * now stays listed when it isn't saved yet, or is saved for the other use, and says so.
 */
function SecretControl({ id, value, pending, controlId, describedBy, invalid, save }: SettingControlProps) {
  const secrets = useSecrets().data?.secrets;
  const control = controlOf(id);
  const use = control.kind === "secret" ? control.use : "read";
  const title = settingOfId(id).title;
  const named = secretNameOf(pending ? pending.value : value) ?? "";
  const fitting = (secrets ?? []).filter((secret) => secret.saved && secret.use === use);
  const current = secrets?.find((secret) => secret.name === named);
  const wrong = !secrets || !named ? null : !current?.saved ? "not saved yet" : current.use !== use ? `saved for ${SECRET_USE_WORDS[current.use].label.toLowerCase()}` : null;

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        value={named}
        onValueChange={(name) => {
          if (name !== named) save(secretReference(name));
        }}
      >
        <SelectTrigger id={controlId} aria-describedby={describedBy} aria-invalid={invalid || wrong ? true : undefined} className="w-full font-mono sm:w-80">
          <SelectValue placeholder="Choose a secret" />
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
      <p className={cn("text-xs", wrong ? "text-destructive" : "text-muted-foreground")}>
        {wrong === "not saved yet" ? (
          <>
            Nothing is saved under {named} yet, so there's none to use. <SecretsLink>Add it under Secrets</SecretsLink>
          </>
        ) : wrong && current ? (
          <>
            {useMismatch(named, current.use, { title, use })} <SecretsLink>Open Secrets</SecretsLink>
          </>
        ) : (
          <>
            One of the secrets saved for {SECRET_USE_WORDS[use].label.toLowerCase()}, by its name. The value itself is kept encrypted, and never shown. <SecretsLink>Open Secrets</SecretsLink>
          </>
        )}
      </p>
    </div>
  );
}

/** A setting this page has no control for: what it holds, and where to change it. */
function InTheFile({ id, value }: SettingControlProps) {
  return <p className="text-sm text-muted-foreground">Now: {valueWords(id, value)}. This one is changed in settings.jsonc itself.</p>;
}
