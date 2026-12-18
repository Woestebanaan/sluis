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
 * - a question, in the agent's words. In the details it's asked in the agent's sidebar, in a
 *   new conversation that opens with it (lib/ask-agent.tsx): I answer there, the chat agent
 *   goes on with the field's task, and what it hands the field (`suggest_field`) shows here as a
 *   press's value does, with Use and Not this. In the New item dialog, which lies over the
 *   sidebar, I answer it under the field and the agent goes on from my answer;
 * - that it has nothing to suggest, with why.
 *
 * After any of them: **For next time**, a field to type what should be different, which adds it
 * to what that field's agent keeps in mind at once, as mine (`PATCH /api/memories/:field`), and
 * offers to try again.
 *
 * It's pressed at an item in the details (useFieldPress), a draft item among them: that one is
 * read from its create draft, and Use changes that draft. And in the New item dialog, at an item
 * that isn't saved yet (useFieldPressAt, with the dialog as the place): it's sent as it stands
 * there, and Use fills in the dialog's field.
 *
 * WrittenQuestion is the same answering under a field for the two fields I write, in that
 * dialog, while their memory says their agent may ask first.
 */
import { alreadyHas, FIELD_AGENTS, isSuggestedField, type AgentPlace, type MemoriesView, type FieldAnswer, type FieldAsked, type FieldName, type FieldPressSubject, type SuggestedField } from "@planner/core";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { shownId } from "@/components/draft-mark";
import { AgentIcon } from "@/components/field-agent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { suggestField } from "@/lib/agent-writing";
import { api } from "@/lib/api";
import { useAskAgent, useHandedSuggestion } from "@/lib/ask-agent";
import { errorMessage } from "@/lib/format";
import type { ItemDrafts } from "@/lib/item-drafts";
import { queryKeys, useAgentServing, useFieldAgent, useFieldAgentOn } from "@/lib/queries";
import { cn } from "@/lib/utils";

type Step =
  | { step: "idle" }
  | { step: "asking" }
  /** `inSidebar`: its question was asked in the agent's sidebar, where I answer it. */
  | { step: "answer"; answer: FieldAnswer; inSidebar?: boolean }
  | { step: "problem"; message: string }
  /** For next time. `problem`: why what I typed wasn't kept. */
  | { step: "next"; saving: boolean; problem?: string }
  | { step: "kept"; text: string };

type ValueAnswer = Extract<FieldAnswer, { kind: "value" }>;

/** How long a question and my answer to it may be, as the agent's port takes them (core's fieldPressRequestSchema). */
const ASKED_LIMIT = 600;

/** Where a field's agent is pressed: the item it's about, and what Use does there. */
export interface PressPlace {
  /** Changes with the item: what the agent gave for another one goes away. */
  key: string | undefined;
  /** The item as the press sends it, or why there's nothing to press at yet. Read when the button is pressed. */
  subject: () => FieldPressSubject | { problem: string };
  /** Use: the value goes where choosing it myself would put it. Resolves false when it didn't. */
  use: (answer: ValueAnswer) => Promise<boolean>;
  /** What Use does here, for its tooltip. */
  useTitle: string;
  /** A question is answered under the field here, and the agent goes on from the answer. */
  answers?: boolean;
  /**
   * The item as a conversation in the sidebar names it. With it, a question is asked there, and
   * what the chat agent hands this field of that item shows here.
   */
  sidebar?: { itemId: string; itemLabel: string; itemTitle: string };
  busy: boolean;
}

export interface FieldPress {
  field: SuggestedField;
  label: string;
  state: Step;
  busy: boolean;
  useTitle: string;
  press: () => void;
  use: () => void;
  /** Where a question is answered under the field: my answer to it, which the agent goes on from. */
  answer?: (text: string) => void;
  /** Not this, and the way on from a question or from nothing to suggest. */
  drop: () => void;
  keep: (text: string) => void;
  close: () => void;
}

/**
 * A field's agent at one place: null for a field that isn't one I choose or set, while the field
 * has no agent that's on, and without a place. What it gave goes away with the item. `where` is
 * the place the button is: the New item dialog's uses its own agent when it has one (PLAN.md M35).
 */
export function useFieldPressAt(named: FieldName | undefined, place: PressPlace | undefined, where: AgentPlace = "item"): FieldPress | null {
  const field = named && isSuggestedField(named) ? named : undefined;
  // Asked for every field, so the hooks run the same each time; the title's stands in where there's none.
  const serving = useAgentServing(field ?? "title", where);
  const on = useFieldAgentOn(serving);
  const client = useQueryClient();
  const [state, setState] = useState<Step>({ step: "idle" });
  const asking = useRef<AbortController | null>(null);
  const key = place?.key;
  // The place as it is now: the item's text may have changed since the last render's press.
  const at = useRef(place);
  at.current = place;

  // Another item, or its place closed: its suggestion isn't wanted any more.
  useEffect(
    () => () => {
      asking.current?.abort();
      asking.current = null;
      setState({ step: "idle" });
    },
    [key],
  );

  // A question goes to the sidebar with the field's memory as it is, so the chat agent does the same task.
  const memory = useFieldAgent(serving)?.memory;
  const memoryNow = useRef(memory);
  memoryNow.current = memory;
  const { askFieldQuestion } = useAskAgent();
  const settle = useCallback(
    (answer: FieldAnswer) => {
      const sidebar = at.current?.sidebar;
      const known = memoryNow.current;
      if (answer.kind !== "question" || !sidebar || !known || !field) return setState({ step: "answer", answer });
      askFieldQuestion({ field, ...sidebar, itemTitle: sidebar.itemTitle.slice(0, 300), question: answer.question.slice(0, ASKED_LIMIT), task: known.task, entries: known.entries.map((entry) => entry.text) });
      setState({ step: "answer", answer, inSidebar: true });
    },
    [askFieldQuestion, field],
  );
  // What the chat agent came to there, as a press's own answer: the api checked it the same way.
  useHandedSuggestion(place?.sidebar?.itemId, field, (handed) => {
    if (!field || handed.kind === "text") return;
    asking.current?.abort();
    const label = FIELD_AGENTS[field].label;
    setState({ step: "answer", answer: handed.kind === "value" ? { kind: "value", fields: handed.fields, shown: handed.shown, reason: handed.reason } : { kind: "nothing", why: alreadyHas(label, handed.shown, handed.reason) } });
  });

  // What this press asked and I answered so far; a press of the button starts over.
  const asked = useRef<FieldAsked>([]);
  const ask = useCallback(() => {
    const subject = at.current?.subject();
    if (!subject || !field) return;
    asking.current?.abort();
    if ("problem" in subject) return setState({ step: "problem", message: subject.problem });
    const controller = new AbortController();
    asking.current = controller;
    setState({ step: "asking" });
    suggestField({ field, ...subject, ...(asked.current.length > 0 ? { asked: asked.current } : {}) }, controller.signal)
      .then((answer) => {
        if (!controller.signal.aborted) settle(answer);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ step: "problem", message: errorMessage(error, "Try again in a minute.") });
      });
  }, [field, settle]);
  const press = useCallback(() => {
    asked.current = [];
    ask();
  }, [ask]);
  const answer = useCallback(
    (text: string) => {
      if (state.step !== "answer" || state.answer.kind !== "question" || !text.trim()) return;
      // The last three, cut to what the agent's port takes.
      asked.current = [...asked.current, { question: state.answer.question.slice(0, ASKED_LIMIT), answer: text.trim().slice(0, ASKED_LIMIT) }].slice(-3);
      ask();
    },
    [ask, state],
  );

  const use = useCallback(() => {
    if (state.step !== "answer" || state.answer.kind !== "value" || !at.current) return;
    // As choosing it myself. What can't be drafted is said by the draft, as it is for a choice of mine.
    void at.current.use(state.answer).then((used) => {
      if (used) setState({ step: "next", saving: false });
    });
  }, [state]);

  const keep = useCallback(
    (text: string) => {
      const wanted = text.trim();
      if (!wanted || !field) return;
      setState({ step: "next", saving: true });
      // The memory as it is now, so nothing kept in mind meanwhile is dropped.
      client
        .fetchQuery({ queryKey: queryKeys.memories, queryFn: api.memories, staleTime: 0 })
        .then((view) => {
          const entries = view.fields.find((one) => one.field === serving)?.memory?.entries ?? [];
          return api.changeMemory({ field: serving, change: { entries: [...entries.map(({ id, text: kept }) => ({ id, text: kept })), { text: wanted }] } });
        })
        .then((saved) => {
          client.setQueryData<MemoriesView>(queryKeys.memories, (view) => view && { ...view, fields: view.fields.map((one) => (one.field === saved.field ? saved : one)) });
          setState({ step: "kept", text: wanted });
        })
        .catch((error: unknown) => setState({ step: "next", saving: false, problem: errorMessage(error, "Try again in a minute.") }));
    },
    [client, field, serving],
  );

  const drop = useCallback(() => setState({ step: "next", saving: false }), []);
  const close = useCallback(() => {
    asking.current?.abort();
    setState({ step: "idle" });
  }, []);

  if (!field || !on || !place) return null;
  return { field, label: FIELD_AGENTS[field].label, state, busy: place.busy, useTitle: place.useTitle, press, use, ...(place.answers ? { answer } : {}), drop, keep, close };
}

/**
 * A field's agent at an item's field in the details. Use is the same as choosing the value
 * myself: it goes into my draft for the item, and for a draft item into the draft that makes it,
 * where a type is where the draft makes the item.
 */
export function useFieldPress(named: FieldName | undefined, fields: ItemDrafts | undefined): FieldPress | null {
  const itemId = fields?.item.id;
  const set = fields?.set;
  const setTarget = fields?.setTarget;
  const busy = fields?.busy ?? false;
  const itemLabel = fields ? shownId(fields.item) : "";
  const itemTitle = fields?.drafted.title ?? "";
  const place = useMemo<PressPlace | undefined>(
    () =>
      itemId && set
        ? {
            key: itemId,
            subject: () => ({ itemId }),
            sidebar: { itemId, itemLabel, itemTitle },
            use: ({ fields: suggested }) => (setTarget && suggested.type !== undefined ? setTarget({ type: suggested.type }) : set(suggested)),
            useTitle: "Puts it into your draft for the item, as choosing it yourself does. Nothing reaches the tool until you apply the draft.",
            busy,
          }
        : undefined,
    [itemId, itemLabel, itemTitle, set, setTarget, busy],
  );
  return useFieldPressAt(named, place);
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

/** Enter in a field under a field sends what's typed there. It never saves what the field stands in: in the New item dialog that's the dialog's form. */
const onEnter = (send: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== "Enter" || event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  event.stopPropagation();
  send();
};

function ForNextTime({ press, saving, problem }: { press: FieldPress; saving: boolean; problem?: string | undefined }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!saving && text.trim()) press.keep(text);
  };
  return (
    // Not a form of its own: in the New item dialog it stands inside the dialog's form.
    <div className="flex flex-col gap-1">
      <label className="flex flex-col gap-1">
        <span className="font-medium">For next time</span>
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onEnter(add)}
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
        <Button type="button" size="xs" variant="outline" disabled={saving || !text.trim()} title={`Adds it to what ${press.label}'s agent keeps in mind, from the next press on`} onClick={add}>
          {saving ? "Adding…" : "Add"}
        </Button>
        <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" disabled={saving} onClick={press.close}>
          Close
        </Button>
      </div>
    </div>
  );
}

/** A question answered under its field: what I type goes back to the agent, which goes on from it. */
function AnswerField({ press, answer }: { press: FieldPress; answer: (text: string) => void }) {
  const [text, setText] = useState("");
  const send = () => {
    if (text.trim()) answer(text);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onEnter(send)}
        aria-label={`Your answer to ${press.label}'s agent`}
        placeholder="Your answer"
        maxLength={ASKED_LIMIT}
        autoFocus
        className="h-7 text-xs md:text-xs"
      />
      <div className="flex items-center gap-1.5">
        <Button type="button" size="xs" disabled={!text.trim()} onClick={send}>
          Answer
        </Button>
        <Button type="button" size="xs" variant="outline" title={`Say what ${press.label}'s agent should know or do differently from now on`} onClick={press.drop}>
          For next time
        </Button>
        <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={press.close}>
          <X aria-hidden />
          Close
        </Button>
      </div>
    </div>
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
            <Button type="button" size="xs" disabled={press.busy} title={press.useTitle} onClick={press.use}>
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
              <span className="font-medium">{answer.kind === "question" ? (state.inSidebar ? "It asks, in the sidebar: " : "It asks: ") : "Nothing to suggest. "}</span>
              {answer.kind === "question" ? answer.question : answer.why}
            </span>
          </p>
          {answer.kind === "question" && press.answer ? (
            <AnswerField press={press} answer={press.answer} />
          ) : (
            <div className="flex items-center gap-1.5">
              <Button type="button" size="xs" variant="outline" title={`Say what ${label}'s agent should know or do differently from now on`} onClick={press.drop}>
                For next time
              </Button>
              <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={press.close}>
                <X aria-hidden />
                Close
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The question of a field I write, answered under the field (the New item dialog): what I type
 * goes back to its agent, which writes from it. Shown only while the field's memory says its
 * agent may ask first.
 */
export function WrittenQuestion({ field, question, onAnswer, onClose, className }: { field: "title" | "description"; question: string; onAnswer: (text: string) => void; onClose: () => void; className?: string }) {
  const { label } = FIELD_AGENTS[field];
  const [text, setText] = useState("");
  const send = () => {
    if (text.trim()) onAnswer(text.trim().slice(0, ASKED_LIMIT));
  };
  return (
    <section className={cn("mt-1 flex flex-col gap-1.5 rounded-md border bg-card p-2 text-xs", className)} data-written-question={field} aria-label={`${label}'s agent`} role="status">
      <p className="flex items-start gap-1.5">
        <AgentIcon className="mt-px" />
        <span className="min-w-0 wrap-anywhere">
          <span className="font-medium">It asks: </span>
          {question}
        </span>
      </p>
      <Input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onEnter(send)}
        aria-label={`Your answer to ${label}'s agent`}
        placeholder="Your answer"
        maxLength={ASKED_LIMIT}
        autoFocus
        className="h-7 text-xs md:text-xs"
      />
      <div className="flex items-center gap-1.5">
        <Button type="button" size="xs" disabled={!text.trim()} onClick={send}>
          Answer
        </Button>
        <Button type="button" size="xs" variant="ghost" className="text-muted-foreground" onClick={onClose}>
          <X aria-hidden />
          Close
        </Button>
      </div>
    </section>
  );
}
