/**
 * The agent's button at a field I choose or set, such as Priority, and what it gives (PLAN.md
 * M30, "The agent's button does the field's task"; apps/agent/src/field.ts).
 *
 * The button shows once the field has a memory that's switched on. A press gives one of three,
 * shown under the field:
 *
 * - a value, with its reason, and **Use** and **Not this**. Use is the same as choosing it
 *   myself: it goes into my draft for the item, which waits for Apply as every draft does. The
 *   button itself drafts nothing;
 * - a question, in the agent's words. Answering it there comes with asking in the sidebar; until
 *   then what I'd answer can be said for next time;
 * - that it has nothing to suggest, with why.
 *
 * After any of them: **For next time**, a field to type what should be different, which adds it
 * to what that field's agent keeps in mind at once, as mine (`PATCH /api/memories/:field`), and
 * offers to try again.
 */
import { FIELD_AGENTS, isSuggestedField, type FieldAgentsResponse, type FieldAnswer, type FieldName, type SuggestedField } from "@planner/core";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AgentIcon } from "@/components/field-agent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { suggestField } from "@/lib/agent-writing";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import type { ItemDrafts } from "@/lib/item-drafts";
import { queryKeys, useFieldAgentOn } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Step =
  | { step: "idle" }
  | { step: "asking" }
  | { step: "answer"; answer: FieldAnswer }
  | { step: "problem"; message: string }
  /** For next time. `problem`: why what I typed wasn't kept. */
  | { step: "next"; saving: boolean; problem?: string }
  | { step: "kept"; text: string };

export interface FieldPress {
  field: SuggestedField;
  label: string;
  state: Step;
  busy: boolean;
  press: () => void;
  use: () => void;
  /** Not this, and the way on from a question or from nothing to suggest. */
  drop: () => void;
  keep: (text: string) => void;
  close: () => void;
}

/**
 * A field's agent at one item's field: null for a field that isn't one I choose or set, while
 * the field has no agent that's on, and for an item that isn't in a tool yet. What it gave goes
 * away with the item.
 */
export function useFieldPress(named: FieldName | undefined, fields: ItemDrafts | undefined): FieldPress | null {
  const field = named && isSuggestedField(named) ? named : undefined;
  // Asked for every field, so the hooks run the same each time; the title's stands in where there's none.
  const on = useFieldAgentOn(field ?? "title");
  const client = useQueryClient();
  const [state, setState] = useState<Step>({ step: "idle" });
  const asking = useRef<AbortController | null>(null);
  const itemId = fields?.item.id;

  // Another item, or the details closed: its suggestion isn't wanted any more.
  useEffect(
    () => () => {
      asking.current?.abort();
      asking.current = null;
      setState({ step: "idle" });
    },
    [itemId],
  );

  const press = useCallback(() => {
    if (!itemId || !field) return;
    asking.current?.abort();
    const controller = new AbortController();
    asking.current = controller;
    setState({ step: "asking" });
    suggestField({ field, itemId }, controller.signal)
      .then((answer) => {
        if (!controller.signal.aborted) setState({ step: "answer", answer });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ step: "problem", message: errorMessage(error, "Try again in a minute.") });
      });
  }, [field, itemId]);

  const set = fields?.set;
  const use = useCallback(() => {
    if (state.step !== "answer" || state.answer.kind !== "value" || !set) return;
    // As choosing it myself: into my draft for the item. What can't be drafted is said by the draft, as it is for a choice of mine.
    void set(state.answer.fields).then((drafted) => {
      if (drafted) setState({ step: "next", saving: false });
    });
  }, [set, state]);

  const keep = useCallback(
    (text: string) => {
      const wanted = text.trim();
      if (!wanted || !field) return;
      setState({ step: "next", saving: true });
      // The memory as it is now, so nothing kept in mind meanwhile is dropped.
      client
        .fetchQuery({ queryKey: queryKeys.memories, queryFn: api.memories, staleTime: 0 })
        .then((view) => {
          const entries = view.fields.find((one) => one.field === field)?.memory?.entries ?? [];
          return api.changeMemory({ field, change: { entries: [...entries.map(({ id, text: kept }) => ({ id, text: kept })), { text: wanted }] } });
        })
        .then((saved) => {
          client.setQueryData<FieldAgentsResponse>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === saved.field ? saved : one)) });
          setState({ step: "kept", text: wanted });
        })
        .catch((error: unknown) => setState({ step: "next", saving: false, problem: errorMessage(error, "Try again in a minute.") }));
    },
    [client, field],
  );

  const drop = useCallback(() => setState({ step: "next", saving: false }), []);
  const close = useCallback(() => {
    asking.current?.abort();
    setState({ step: "idle" });
  }, []);

  // A draft item isn't in a tool yet: its fields get their agent with the New item dialog's.
  if (!field || !on || !fields || fields.newItem) return null;
  return { field, label: FIELD_AGENTS[field].label, state, busy: fields.busy, press, use, drop, keep, close };
}

/** The agent's button at the field: a press asks for a suggestion. `className` hides it until the pointer or the focus is at the field. */
export function FieldPressButton({ press, className }: { press: FieldPress; className?: string }) {
  const asking = press.state.step === "asking";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      // Shown while it works or has something under the field, wherever the pointer is.
      className={cn("size-5 text-foreground", press.state.step === "idle" && className)}
      aria-label={`Ask ${press.label}'s agent`}
      title={asking ? `${press.label}'s agent is at it…` : `Let ${press.label}'s agent suggest one: you see it before anything is drafted`}
      aria-busy={asking || undefined}
      disabled={asking || press.busy}
      onClick={press.press}
    >
      {asking ? <Loader2 className="animate-spin" /> : <AgentIcon />}
    </Button>
  );
}

function ForNextTime({ press, saving, problem }: { press: FieldPress; saving: boolean; problem?: string | undefined }) {
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    press.keep(text);
  };
  return (
    <form className="flex flex-col gap-1" onSubmit={submit}>
      <label className="flex flex-col gap-1">
        <span className="font-medium">For next time</span>
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="What should be different?"
          aria-describedby={problem ? `${press.field}-next-problem` : undefined}
          maxLength={300}
          disabled={saving}
          className="h-7 text-xs md:text-xs"
        />
      </label>
      {problem && (
        <p id={`${press.field}-next-problem`} role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <Button type="submit" size="xs" variant="outline" disabled={saving || !text.trim()} title={`Adds it to what ${press.label}'s agent keeps in mind, from the next press on`}>
          {saving ? "Adding…" : "Add"}
        </Button>
        <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" disabled={saving} onClick={press.close}>
          Close
        </Button>
      </div>
    </form>
  );
}

/** What the press gave, under the field. Nothing until it gave something. */
export function FieldPressAnswer({ press, className }: { press: FieldPress; className?: string }) {
  const { state, label } = press;
  if (state.step === "idle" || state.step === "asking") return null;
  const box = cn("mt-1 flex flex-col gap-1.5 rounded-md border bg-card p-2 text-xs", className);
  if (state.step === "problem") {
    return (
      <div className={box} data-field-suggestion={press.field} role="alert">
        <p className="text-destructive">{state.message}</p>
        <div>
          <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={press.close}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  if (state.step === "next") {
    return (
      <div className={box} data-field-suggestion={press.field}>
        <ForNextTime press={press} saving={state.saving} problem={state.problem} />
      </div>
    );
  }
  if (state.step === "kept") {
    return (
      <div className={box} data-field-suggestion={press.field} role="status">
        <p className="flex items-start gap-1.5">
          <Check className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="min-w-0 wrap-anywhere">
            {label}'s agent keeps in mind from now on: “{state.text}”
          </span>
        </p>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" disabled={press.busy} onClick={press.press}>
            Try again
          </Button>
          <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={press.close}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  const { answer } = state;
  return (
    <section className={box} data-field-suggestion={press.field} aria-label={`${label}'s agent`} role="status">
      {answer.kind === "value" ? (
        <>
          <p className="flex items-start gap-1.5">
            <AgentIcon className="mt-px" />
            <span className="min-w-0 text-sm font-medium wrap-anywhere">{answer.shown}</span>
          </p>
          {answer.reason && <p className="wrap-anywhere text-muted-foreground">{answer.reason}</p>}
          <div className="flex items-center gap-1.5">
            <Button type="button" size="xs" disabled={press.busy} title="Puts it into your draft for the item, as choosing it yourself does. Nothing reaches the tool until you apply the draft." onClick={press.use}>
              Use
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={press.drop}>
              Not this
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="flex items-start gap-1.5">
            <AgentIcon className="mt-px" />
            <span className="min-w-0 wrap-anywhere">
              <span className="font-medium">{answer.kind === "question" ? "It asks: " : "Nothing to suggest. "}</span>
              {answer.kind === "question" ? answer.question : answer.why}
            </span>
          </p>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="xs" variant="outline" title={`Say what ${label}'s agent should know or do differently from now on`} onClick={press.drop}>
              For next time
            </Button>
            <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={press.close}>
              <X aria-hidden />
              Close
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
