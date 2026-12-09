/**
 * The pieces the settings page's forms share (PLAN.md milestone 24): a labelled field with a
 * hint, a token or key that goes in and is never shown again, and the row of buttons under a form.
 */
import { CalendarDays } from "lucide-react";
import { useId, type ReactNode } from "react";
import { DatePicker } from "@/components/date-picker";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dayDate } from "@/lib/format";

/** A label, its field and a line of help, stacked. `children` gets the field's id and the hint's. */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (ids: { id: string; hintId: string | undefined }) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, hintId })}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  invalid,
  type = "text",
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Why the api refused this field. Shown in place of the hint. */
  invalid?: string | undefined;
  type?: "text" | "email" | "url";
}) {
  return (
    <Field label={label} hint={invalid ? <span className="text-destructive">{invalid}</span> : hint}>
      {({ id, hintId }) => (
        <Input
          id={id}
          type={type}
          value={value}
          placeholder={placeholder}
          aria-describedby={hintId}
          aria-invalid={invalid ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          className="md:text-sm"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** What I typed for a token, or that the saved one should go. */
export interface TokenDraft {
  text: string;
  remove: boolean;
}
export const NO_TOKEN_CHANGE: TokenDraft = { text: "", remove: false };

/** What goes to the api: the new token, null to remove the saved one, or nothing to keep it. */
export function tokenInput(draft: TokenDraft): { value: string | null } | undefined {
  if (draft.text.trim()) return { value: draft.text.trim() };
  return draft.remove ? { value: null } : undefined;
}

/**
 * A token or key. The page never has the saved one: it knows only that there is one, shows that,
 * and takes a new one to replace it. `expiresAt` adds the day it runs out, which the app warns
 * about beforehand; `locked` says why it can't be saved here.
 */
export function TokenField({
  label,
  hint,
  saved,
  draft,
  onChange,
  locked,
  expiresAt,
  onExpiresAt,
}: {
  label: string;
  hint?: ReactNode;
  saved: boolean;
  draft: TokenDraft;
  onChange: (draft: TokenDraft) => void;
  locked?: string | undefined;
  expiresAt?: string | null;
  onExpiresAt?: (day: string | null) => void;
}) {
  const removing = draft.remove && !draft.text;
  return (
    <Field label={label} hint={locked ? <span className="text-destructive">{locked}</span> : removing ? "Removed when you save." : hint}>
      {({ id, hintId }) => (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={id}
            type="password"
            value={draft.text}
            disabled={locked !== undefined || removing}
            placeholder={removing ? "" : saved ? "Saved. Type a new one to replace it." : "Paste it here"}
            aria-describedby={hintId}
            // A token isn't a password of this site: no manager should offer one, or offer to keep it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            className="min-w-48 flex-1 md:text-sm"
            onChange={(event) => onChange({ text: event.target.value, remove: draft.remove })}
          />
          {onExpiresAt && (
            <DatePicker label={`${label} runs out on`} value={expiresAt ?? ""} onChange={(day) => onExpiresAt(day || null)}>
              <Button type="button" variant="outline" size="sm" className="h-9 font-normal" aria-label={`${label} runs out: ${expiresAt ? dayDate(expiresAt) : "no day given"}`}>
                <CalendarDays className="text-muted-foreground" />
                {expiresAt ? `Runs out ${dayDate(expiresAt)}` : "Runs out on…"}
              </Button>
            </DatePicker>
          )}
          {saved && !draft.text && (
            <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => onChange({ text: "", remove: !draft.remove })}>
              {draft.remove ? "Keep" : "Remove"}
            </Button>
          )}
        </div>
      )}
    </Field>
  );
}

/** Under a form: what went wrong, that it isn't saved yet, Cancel and Save. `children` come first, on the left. */
export function FormActions({
  changed,
  saving,
  saved,
  problem,
  saveLabel = "Save",
  onCancel,
  onSave,
  children,
}: {
  changed: boolean;
  saving: boolean;
  /** The last save went through and nothing changed since. */
  saved: boolean;
  problem: string | null;
  saveLabel?: string;
  onCancel: () => void;
  onSave: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Problem text={problem} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto flex items-center gap-2">{children}</div>
        {saved && !changed && (
          <span role="status" className="text-xs text-muted-foreground">
            Saved.
          </span>
        )}
        {changed && (
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="button" size="sm" disabled={!changed || saving} onClick={onSave}>
          {saving ? "Saving…" : saveLabel}
        </Button>
      </div>
    </div>
  );
}
