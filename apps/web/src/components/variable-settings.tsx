/**
 * Settings › Variables (PLAN.md M38): the texts a setting names as `${variable:name}`
 * (/api/variables). They aren't settings, so they're in the page's menu under the line, above
 * Secrets, which a setting names the same way. A variable is no secret: its value shows.
 *
 * Two tables. Mine first, each value changed in place and saved by itself, as a setting's row
 * is: when I leave the field or press Enter, with Escape to put back what was there. A name a
 * setting uses that isn't there is among them, so what's missing is added where it shows.
 * Then sluis's own, which only show: what this computer is called and where it is, and the
 * chat model as a container reaches it. They follow the computer by themselves.
 *
 * Every row has Copy, for the text a setting takes. Which settings name one is said only where
 * it matters: when it has no value, and before it's removed. Mine are lines of variables.jsonc
 * in the data folder; what's wrong in that file is said on top.
 */
import { variableNameProblem, variableReference, type VariablesView, type VariableView } from "@planner/core";
import { cn } from "cn";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { draftKeys, useDraftText } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/format";
import { useChangeVariable, useVariables } from "@/lib/queries";

const COLUMNS = 3;
const HEAD = "bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";
const usedIn = (variable: VariableView): string => new Intl.ListFormat("en", { type: "conjunction" }).format(variable.usedBy.map((by) => by.title));

/** Copies the text a setting takes. Says so in its own place for a moment. */
function CopyReference({ name }: { name: string }) {
  const [said, setSaid] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), 2_000);
    return () => clearTimeout(timer);
  }, [said]);
  const reference = variableReference(name);
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      className="size-7 text-muted-foreground"
      aria-label={said === "copied" ? `Copied ${reference}` : `Copy ${reference}`}
      title={said === "failed" ? "Couldn't copy" : `Copy ${reference}, to name it in a setting`}
      onClick={() =>
        void navigator.clipboard.writeText(reference).then(
          () => setSaid("copied"),
          () => setSaid("failed"),
        )
      }
    >
      {said === "copied" ? <Check /> : <Copy />}
    </Button>
  );
}

/** One of mine, or a name a setting uses that isn't there yet. */
function MineRows({ variable }: { variable: VariableView }) {
  const change = useChangeVariable();
  const stored = variable.value ?? "";
  const missing = variable.value === null;
  const draft = useDraftText(stored);
  const [sure, setSure] = useState(false);
  const save = () => {
    const typed = draft.text.trim();
    // Emptied isn't taken out: that's Remove, which asks first when a setting names it.
    if (!draft.dirty || typed === stored || typed === "") draft.settle(stored);
    else change.mutate({ name: variable.name, value: typed }, { onSuccess: () => draft.settle(typed) });
  };
  const remove = () => change.mutate({ name: variable.name, value: null }, { onSuccess: () => setSure(false) });
  return (
    <TableBody aria-label={variable.name} className="border-b last:border-b-0 [&_tr]:border-0 [&_tr]:hover:bg-transparent">
      <TableRow>
        <TableCell className="pl-3 font-mono font-medium whitespace-normal wrap-anywhere">{variable.name}</TableCell>
        <TableCell>
          <Input
            aria-label={`The value of ${variable.name}`}
            aria-invalid={change.isError ? true : undefined}
            value={draft.text}
            placeholder={missing ? "No value yet" : undefined}
            autoComplete="off"
            spellCheck={false}
            className={cn("h-8 font-mono md:text-xs", missing && "border-amber-500/60")}
            onChange={(event) => {
              if (change.isError) change.reset();
              draft.type(event.target.value);
            }}
            onBlur={save}
            onKeyDown={draftKeys(save, () => {
              change.reset();
              draft.settle(stored);
            })}
          />
        </TableCell>
        <TableCell className="sticky right-0 bg-background pr-3">
          <div className="flex items-center justify-end gap-1">
            <CopyReference name={variable.name} />
            {missing ? (
              <span className="size-7" aria-hidden />
            ) : (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="size-7 text-destructive hover:text-destructive"
                disabled={sure || change.isPending}
                aria-label={`Remove ${variable.name}`}
                title="Remove"
                onClick={() => (variable.usedBy.length > 0 ? setSure(true) : remove())}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        </TableCell>
      </TableRow>
      {(sure || change.isError || missing) && (
        <TableRow>
          <TableCell colSpan={COLUMNS} className="px-3 pt-0 whitespace-normal">
            <div className="flex flex-col gap-2">
              {missing && !change.isError && <p className="text-xs text-amber-700 dark:text-amber-400">No value yet, so what needs it isn&apos;t used. Named by {usedIn(variable)}.</p>}
              {sure && (
                <div role="group" aria-label={`Remove ${variable.name}?`} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    Remove {variable.name}? {usedIn(variable)} {variable.usedBy.length === 1 ? "names" : "name"} it.
                  </span>
                  <Button type="button" size="sm" variant="destructive" disabled={change.isPending} onClick={remove}>
                    Remove
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      change.reset();
                      setSure(false);
                    }}
                  >
                    Keep
                  </Button>
                </div>
              )}
              <Problem text={change.isError ? errorMessage(change.error) : null} />
            </div>
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  );
}

/** One of sluis's own: what it is under its name, and its value as it is now. */
function OwnRow({ variable }: { variable: VariableView }) {
  return (
    <TableRow aria-label={variable.name} className="hover:bg-transparent">
      <TableCell className="pl-3 align-top whitespace-normal">
        <span className="font-mono font-medium wrap-anywhere">{variable.name}</span>
        <p className="text-xs text-muted-foreground">{variable.description}</p>
      </TableCell>
      <TableCell className="align-top font-mono text-xs/6 whitespace-normal wrap-anywhere">{variable.value ?? <span className="font-sans text-muted-foreground">Not set: there&apos;s no chat model</span>}</TableCell>
      <TableCell className="sticky right-0 bg-background pr-3 align-top">
        <div className="flex justify-end">
          <CopyReference name={variable.name} />
        </div>
      </TableCell>
    </TableRow>
  );
}

function VariablesTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table aria-label={label} className="min-w-lg table-fixed">
        <TableHeader>
          <TableRow className={cn("hover:bg-transparent", HEAD)}>
            <TableHead className="w-[45%] pl-3">Name</TableHead>
            <TableHead>Value</TableHead>
            <TableHead className={cn("sticky right-0 w-20 pr-3", HEAD)}>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        {children}
      </Table>
    </div>
  );
}

/** The form in the dialog New variable opens. */
function NewVariable({ view, onSaved }: { view: VariablesView; onSaved: () => void }) {
  const change = useChangeVariable();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [nameId, valueId] = [useId(), useId()];
  const typed = name.trim();
  const there = view.variables.find((variable) => !variable.system && variable.name === typed && variable.value !== null);
  const invalid = typed === "" ? undefined : (variableNameProblem(typed) ?? (there ? "There's a variable with this name already. Change it in the table." : undefined));
  const ready = typed !== "" && invalid === undefined && value.trim() !== "" && !change.isPending;
  const submit = () => {
    if (ready) change.mutate({ name: typed, value: value.trim() }, { onSuccess: onSaved });
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input id={nameId} value={name} placeholder="model.host" aria-describedby={`${nameId}-hint`} aria-invalid={invalid ? true : undefined} autoComplete="off" spellCheck={false} className="md:text-sm" onChange={(event) => setName(event.target.value)} />
        <p id={`${nameId}-hint`} className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>
          {invalid ?? `A setting names it as ${variableReference(typed || "name")}.`}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={valueId}>Value</Label>
        <Input id={valueId} value={value} aria-describedby={`${valueId}-hint`} autoComplete="off" spellCheck={false} className="md:text-sm" onChange={(event) => setValue(event.target.value)} />
        <p id={`${valueId}-hint`} className="text-xs text-muted-foreground">
          Kept as plain text. A token or a key goes in Secrets.
        </p>
      </div>
      <Problem text={change.isError ? errorMessage(change.error) : null} />
      <Button type="submit" className="self-end" disabled={!ready}>
        {change.isPending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

/** Beside the section's title: New variable. */
export function VariableActions() {
  const view = useVariables().data;
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={!view}>
          <Plus /> New variable
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New variable</DialogTitle>
          <DialogDescription>A text to name in any setting, and change in one place.</DialogDescription>
        </DialogHeader>
        {view && <NewVariable view={view} onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

export function VariableSettings() {
  const variables = useVariables();
  const view = variables.data;
  if (!view) return <Problem text={variables.isError ? errorMessage(variables.error, "Couldn't read the variables.") : null} />;
  const mine = view.variables.filter((variable) => !variable.system);
  const own = view.variables.filter((variable) => variable.system);
  return (
    <div className="flex flex-col gap-6">
      {view.problems.length > 0 && (
        <ul aria-label="Wrong in variables.jsonc" className="flex flex-col gap-1 text-xs text-destructive">
          {view.problems.map((problem) => (
            <li key={`${problem.line ?? ""} ${problem.message}`}>
              {problem.line === undefined ? "" : `Line ${problem.line}: `}
              {problem.message}
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="variables-mine" className="flex flex-col gap-2">
        <h3 id="variables-mine" className="text-sm font-medium">
          Yours
        </h3>
        {mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          <VariablesTable label="Your variables">
            {mine.map((variable) => (
              <MineRows key={variable.name} variable={variable} />
            ))}
          </VariablesTable>
        )}
      </section>
      <section aria-labelledby="variables-own" className="flex flex-col gap-2">
        <h3 id="variables-own" className="text-sm font-medium">
          From sluis
        </h3>
        <p className="text-xs text-muted-foreground">These follow this computer and your chat model by themselves.</p>
        <VariablesTable label="sluis's own variables">
          <TableBody>
            {own.map((variable) => (
              <OwnRow key={variable.name} variable={variable} />
            ))}
          </TableBody>
        </VariablesTable>
      </section>
    </div>
  );
}
