/**
 * Add connection, beside Connections' title (PLAN.md M40): a connection under a name of my own,
 * of any tool, also one that has a connection already: several of a tool are read side by side.
 * It asks which tool, the name, which is fixed from then on since
 * it's in settings.jsonc and goes into its items' ids, and what it's shown as, which can change.
 * Adding one writes its `tool` line, and its title when I gave one, as any change on this page
 * is written; its other rows are filled in its box, which the page then shows. Nothing is read
 * from it before that, and adding it changes nothing in Jira, Azure DevOps or GitHub.
 * A second connection to a site another one is of is refused when its site is filled in (M40,
 * choice 4): one site is read once.
 */
import { newConnectionNameProblem, SOURCE_LABELS, type Source } from "@planner/core";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { Plus } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSettings } from "@/lib/queries";
import { partSearch } from "@/lib/settings-sections";
import { TOOLS_IN_SETTINGS } from "@/lib/tools-in-settings";

/** The longest a connection's shown name is: its `title` line's own check says so too. */
const TITLE_MAX = 40;

function NewConnection({ names, onAdded }: { names: readonly { name: string }[]; onAdded: (name: string) => void }) {
  const tools = TOOLS_IN_SETTINGS;
  const [tool, setTool] = useState<Source | undefined>(tools.length === 1 ? tools[0] : undefined);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const toolId = useId();
  const nameId = useId();
  const titleId = useId();
  const add = useChangeSettings();
  const typed = name.trim();
  const shown = title.trim();
  const invalid = typed === "" ? undefined : newConnectionNameProblem(typed, names);
  const tooLong = shown.length > TITLE_MAX ? `A connection's shown name is ${TITLE_MAX} characters at most.` : undefined;
  const ready = tool !== undefined && typed !== "" && invalid === undefined && tooLong === undefined && !add.isPending;
  const submit = () => {
    if (!ready) return;
    add.mutate({ set: { [`connections.${typed}.tool`]: tool, ...(shown === "" ? {} : { [`connections.${typed}.title`]: shown }) } }, { onSuccess: () => onAdded(typed) });
  };
  const change = <T,>(set: (next: T) => void) => (next: T) => {
    add.reset();
    set(next);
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
        <span id={toolId} className="text-sm leading-none font-medium">
          Tool
        </span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={tool ?? ""}
          aria-labelledby={toolId}
          className="self-start"
          onValueChange={(next) => {
            const picked = tools.find((one) => one === next);
            if (picked) change(setTool)(picked);
          }}
        >
          {tools.map((one) => (
            <ToggleGroupItem key={one} value={one} className="px-3">
              {SOURCE_LABELS[one]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">Which tool it's a connection of. That never changes. A tool can have several, each to another site, organization or account.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          placeholder="work"
          aria-describedby={`${nameId}-hint`}
          aria-invalid={invalid ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          className="md:text-sm"
          onChange={(event) => change(setName)(event.target.value)}
        />
        <p id={`${nameId}-hint`} className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>
          {invalid ?? "Its name in settings.jsonc: lower-case letters, digits and hyphens. It stays as you give it here."}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={titleId}>Shown as</Label>
        <Input
          id={titleId}
          value={title}
          placeholder={typed === "" ? "Work" : typed}
          aria-describedby={`${titleId}-hint`}
          aria-invalid={tooLong ? true : undefined}
          autoComplete="off"
          className="md:text-sm"
          onChange={(event) => change(setTitle)(event.target.value)}
        />
        <p id={`${titleId}-hint`} className={cn("text-xs", tooLong ? "text-destructive" : "text-muted-foreground")}>
          {tooLong ?? "What it's called in sluis. Leave it empty to call it by its name; you can change it later."}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Problem text={add.isError ? errorMessage(add.error) : null} />
        <div className="flex items-center justify-end gap-2">
          <Button type="submit" size="sm" disabled={!ready}>
            {add.isPending ? "Adding…" : "Add connection"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Add connection, beside the section's title: opens the form, which closes once its connection is on the page and goes to its box. */
export function AddConnectionButton() {
  const view = useSettings().data;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={button} type="button" size="sm" disabled={!view}>
          <Plus />
          Add connection
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        // The button gets the focus back without the page scrolling up to it: the new connection's box has just come into view.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          button.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>A new connection</DialogTitle>
          <DialogDescription>One site, organization or account of a tool, under a name of your own. Nothing is read from it until its rows are filled in.</DialogDescription>
        </DialogHeader>
        {view && (
          <NewConnection
            names={view.connections}
            onAdded={(name) => {
              setOpen(false);
              void navigate({ to: "/settings", search: partSearch("connections", name) });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
