/**
 * The "New item" dialog: a title and a description, saved as a draft (PLAN.md section 15). The
 * command menu opens it (command-menu.tsx), and the + on a graph card for an item under that card
 * (work-item-graph/work-item-graph.tsx).
 *
 * Quick on purpose. The draft goes to the tool, project and type used last (lib/new-item.ts), or
 * from a graph card to the card's tool and project as a type that can sit under it. A Parent
 * field picks its parent from the "Move under…" list (parent-list.tsx), the card's item to start
 * with; it isn't there when the type can't have one. The rest
 * (the type itself, the state, assignee, sprint…) is filled in afterwards in
 * the draft item's details, which open once it's saved, and nothing reaches the tool until
 * Apply there. Both fields are needed. Enter in the title goes on to the description while
 * that's empty; Save or send's shortcut (⌘Enter or Ctrl+Enter) saves from either field.
 *
 * The fields' agents (PLAN.md M30): each field whose agent is on has the agent's button inside
 * it, at its right end, and nothing else of the agent's, since the dialog lies over the sidebar.
 * They're the dialog's own two (PLAN.md M30, "New item's agents"), apart from the item's Title
 * and Description, each with its own memory. The title's writes a title from the description,
 * which I can keep, edit or ask again. The description's writes a first description from the
 * title and what I noted in the field, and Put mine back undoes it.
 * Parent's suggests an item to put it under (field-suggestion.tsx): the item goes to the agent
 * as it stands here, nothing is stored for it, and Use picks the parent as I would. A question
 * it asks is answered under the field, and so is the one question the title's or the
 * description's agent asks first while its memory says it may: the agent then writes from my
 * answer. With AI off, or a field's agent, the button isn't there.
 *
 * A long description scrolls inside its field, so the title and Save draft stay on screen: the
 * field grows with its text up to half the window's height.
 *
 * Files: Add files (or other files dropped on the description) are stored here and go with the
 * draft, attached once Apply creates the item. An image pasted or dropped into the description
 * goes into its text (lib/description-images.ts); Apply sends it along with the description.
 */
import {
  ATTACHMENT_SIZE_LIMIT,
  allowedParentKinds,
  ATTACHMENTS_PER_DRAFT,
  canHaveParent,
  displayId,
  newItemId,
  PARENT_RULES,
  SOURCE_LABELS,
  withArticle,
  type AttachmentFile,
  type FieldAsked,
  type HierarchyOptions,
  type WorkItem,
} from "@planner/core";
import { useForm } from "@tanstack/react-form";
import { Loader2, Paperclip, X } from "lucide-react";
import { cn } from "cn";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { draftOf } from "@/components/draft-mark";
import { AgentIcon } from "@/components/field-agent";
import { FieldPressAnswer, useFieldPressAt, WrittenQuestion, type FieldPress, type PressPlace } from "@/components/field-suggestion";
import { ParentList } from "@/components/parent-list";
import { PickedItem, PICKER_BUTTON } from "@/components/parent-search";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { useSelectItem } from "@/lib/details";
import { hierarchyOptions } from "@/lib/editing";
import { childChoice, newItemSubject, readLastChoice, startingChoice } from "@/lib/new-item";
import { useFieldAgentOn, useMeta } from "@/lib/queries";
import { suggestNewTitle, writeNewDescription } from "@/lib/agent-writing";
import { errorMessage, fileSize } from "@/lib/format";
import { imagesRefusal, STILL_ADDING, useDescriptionImages } from "@/lib/description-images";
import { useSendKeys } from "@/lib/shortcuts";

type FieldName = "title" | "description";

const MISSING: Record<FieldName, string> = {
  title: "Give it a title.",
  description: "Describe it: what it's about, and what done looks like.",
};

/** A missing title, while AI is on and the agent can write one. */
const TITLE_OR_AGENT = "Give it a title, or let the agent write one from the description.";

/** A field's label, its control (with the id `new-<name>`), and what's missing from it: `problem`, or the field's usual words. */
function Field({ name, label, missing, problem, className, children }: { name: FieldName; label: string; missing: boolean; problem?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={`new-${name}`}>{label}</Label>
      {children}
      {missing && (
        <p id={`new-${name}-problem`} className="text-xs text-destructive">
          {problem ?? MISSING[name]}
        </p>
      )}
    </div>
  );
}

/** A draft item can't be a parent until it's applied (draftItemProblem in packages/core). */
const notDraftItems = (candidates: readonly WorkItem[]) => candidates.filter((candidate) => !draftOf(candidate)?.isNew);

/** "Parent": a dropdown with the "Move under…" list, the way a graph card's parent was changed. */
function ParentField({
  subject,
  hierarchy,
  parent,
  onChange,
  press,
}: {
  subject: Pick<WorkItem, "kind" | "source">;
  hierarchy: HierarchyOptions;
  parent: WorkItem | null;
  onChange: (parent: WorkItem | null) => void;
  /** Parent's agent, while it's on: its button at the field's right end, and what it gave under the field. */
  press: FieldPress | null;
}) {
  const [open, setOpen] = useState(false);
  const asking = press?.state.step === "asking";
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="new-parent">Parent</Label>
      <Popover open={open} onOpenChange={setOpen}>
        {/* The agent's button lies on the field's right end, as the title's does; it's no part of the list's button. */}
        <div className="relative">
          <PopoverTrigger asChild>
            <Button id="new-parent" type="button" variant="outline" role="combobox" aria-expanded={open} className={cn(PICKER_BUTTON, press && "pr-10 has-[>svg]:pr-10")}>
              <PickedItem item={parent} placeholder="No parent" />
            </Button>
          </PopoverTrigger>
          {press && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="absolute top-1.5 right-1.5 text-muted-foreground"
              aria-label="Ask Parent's agent"
              title={asking ? "Parent's agent is at it…" : "Let Parent's agent suggest one: you see it before it's picked"}
              aria-busy={asking || undefined}
              disabled={asking}
              onClick={press.press}
            >
              {asking ? <Loader2 className="animate-spin" /> : <AgentIcon className="size-4" />}
            </Button>
          )}
        </div>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-80 p-0">
          <ParentList
            subject={subject}
            hierarchy={hierarchy}
            heading={`Put the new ${subject.source.type} under…`}
            current={parent ? `Now under ${displayId(parent)} ${parent.title}` : "No parent yet"}
            accept={notDraftItems}
            none={parent ? "No parent" : undefined}
            onSelect={(picked) => {
              setOpen(false);
              onChange(picked);
            }}
          />
        </PopoverContent>
      </Popover>
      {press && <FieldPressAnswer press={press} className="mt-0" />}
    </div>
  );
}

/**
 * `parent`: the item it goes under to start with (a graph card's +). It's drafted in that item's
 * tool and project, as a type that can sit under it.
 */
export function NewItemDialog({
  open,
  onOpenChange: setOpen,
  parent: startParent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parent?: WorkItem | undefined;
}) {
  const { data: meta } = useMeta();
  // The agent writes the title only while AI is on (Settings, under AI) and this dialog's title agent is (PLAN.md M30).
  const ai = useFieldAgentOn("newTitle");
  // This dialog's description agent, the same way: it writes a first description from the title and my notes.
  const descriptionAi = useFieldAgentOn("newDescription");
  const [improving, setImproving] = useState(false);
  // What I wrote, while the field holds the agent's version of it.
  const [mine, setMine] = useState<string | null>(null);
  const improvement = useRef<AbortController | null>(null);
  const { saveDraft } = useChanges();
  const select = useSelectItem();
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<ReadonlySet<FieldName>>(new Set());
  const [suggesting, setSuggesting] = useState(false);
  const suggestion = useRef<AbortController | null>(null);
  // What the title's or the description's agent asks first, while its memory says it may: answered
  // under the field, since this dialog lies over the sidebar. `asked` is what it asked before.
  const [question, setQuestion] = useState<{ field: "title" | "description"; question: string; asked: FieldAsked } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Files stored here for the new item, and how many are still on their way.
  const [files, setFiles] = useState<readonly AttachmentFile[]>([]);
  const [adding, setAdding] = useState(0);

  // Where it goes: the tool, project and type used last, as far as they still exist, or under the card it came from. Read again each time it opens.
  const target = useMemo(() => {
    const last = readLastChoice();
    return (startParent && childChoice(meta, startParent, last)) || startingChoice(meta, last);
  }, [meta, open, startParent]);
  const tool = target.system ? SOURCE_LABELS[target.system] : "";
  const hierarchy = useMemo(() => hierarchyOptions(meta), [meta]);
  const subject = useMemo(() => newItemSubject(meta, target), [meta, target]);
  // The Parent field: on the full site, for a type that can have one.
  const parentField = subject && canHaveParent(subject, hierarchy) ? subject : undefined;
  const [parent, setParent] = useState<WorkItem | null>(null);
  // The card's item, when the new item can sit under it.
  const fitsUnder = (item: WorkItem | undefined): item is WorkItem =>
    !!item &&
    !!parentField &&
    item.source.system === parentField.source.system &&
    (!PARENT_RULES[item.source.system].sameProject || item.source.project === parentField.source.project) &&
    allowedParentKinds(parentField, hierarchy).includes(item.kind);

  const filled = (name: FieldName) => setMissing((was) => (was.has(name) ? new Set([...was].filter((other) => other !== name)) : was));

  const form = useForm({
    defaultValues: { title: "", description: "" },
    onSubmit: async ({ value }) => {
      setProblem(null);
      const title = value.title.trim();
      const description = value.description.trim();
      const gaps = new Set<FieldName>([...(title ? [] : (["title"] as const)), ...(description ? [] : (["description"] as const))]);
      setMissing(gaps);
      if (gaps.size > 0) {
        (gaps.has("title") ? titleRef : descriptionRef).current?.focus();
        return;
      }
      if (!target.system || !target.project || !target.type) {
        setProblem("There's no project to draft it in: the app hasn't synced one yet. Sync first, then try again.");
        return;
      }
      if (adding > 0 || images.uploading) {
        setProblem(adding > 0 ? "A file is still being added. Save once it's in." : STILL_ADDING);
        return;
      }
      const outcome = await saveDraft({
        kind: "create",
        target: { system: target.system, ...(target.connection !== undefined ? { connection: target.connection } : {}), project: target.project, type: target.type },
        fields: { title, description: value.description.trimEnd(), ...(parentField && parent ? { parentId: parent.id } : {}) },
        ...(files.length > 0 ? { attachments: [...files] } : {}),
      });
      if (outcome.status !== "drafted") {
        // The toast says so too; the dialog stays, with what was typed, to try again.
        setProblem(outcome.error);
        return;
      }
      const draftId = outcome.draftIds[0];
      const id = draftId ? newItemId(draftId) : undefined;
      setOpen(false);
      if (id) select(id);
    },
  });

  // Each time it opens: nothing typed yet. A title still being written is dropped when it closes.
  useEffect(() => {
    if (open) {
      form.reset();
      setProblem(null);
      setMissing(new Set());
      setFiles([]);
      setMine(null);
      setQuestion(null);
      setParent(fitsUnder(startParent) ? startParent : null);
    }
    return () => {
      suggestion.current?.abort();
      suggestion.current = null;
      setSuggesting(false);
      improvement.current?.abort();
      improvement.current = null;
      setImproving(false);
    };
  }, [open]);

  // Parent's agent (field-suggestion.tsx): pressed at the item as it stands here, which isn't saved yet.
  const parentPlace = useMemo<PressPlace | undefined>(() => {
    const { system, connection, project, type } = target;
    if (!open || !parentField || !system || !project || !type) return undefined;
    return {
      key: `${system}:${connection ?? ""}:${project}:${type}`,
      subject: () => {
        const title = form.state.values.title.trim();
        const description = form.state.values.description.trim();
        if (!title && !description) return { problem: "Write the title or the description first: Parent's agent goes by them." };
        return { newItem: { target: { system, ...(connection !== undefined ? { connection } : {}), project, type }, fields: { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(parent ? { parentId: parent.id } : {}) } } };
      },
      use: async ({ fields: suggested }) => {
        if (suggested.parentId === undefined) return false;
        if (suggested.parentId === null) {
          setParent(null);
          return true;
        }
        try {
          setParent((await api.item(suggested.parentId)).item);
          return true;
        } catch (error) {
          setProblem(`The parent wasn't picked: ${errorMessage(error, "it couldn't be read. Pick it from the list.")}`);
          return false;
        }
      },
      useTitle: "Picks it as the parent here, as choosing it from the list does. Nothing is saved until Save draft.",
      answers: true,
      busy: false,
    };
  }, [open, target, parentField, parent]);
  const parentPress = useFieldPressAt("parentId", parentPlace, "newItem");

  /** What it asked so far with my answer to the last of it: the last three, as the agent's port takes them. */
  const answered = (field: "title" | "description", answer: string): FieldAsked => (question?.field === field ? [...question.asked, { question: question.question.slice(0, 600), answer }].slice(-3) : []);

  /** The agent's title for the description, in the title field. One typed in the meantime stays. `asked`: my answers to what it asked first. */
  const writeTitle = async (asked: FieldAsked = []) => {
    const description = form.state.values.description.trim();
    setProblem(null);
    setQuestion(null);
    if (!description) {
      setMissing((was) => new Set([...was, "description"]));
      setProblem("Write the description first: the agent makes the title from it.");
      descriptionRef.current?.focus();
      return;
    }
    suggestion.current?.abort();
    const controller = new AbortController();
    suggestion.current = controller;
    const before = form.state.values.title;
    setSuggesting(true);
    try {
      const written = await suggestNewTitle(description, controller.signal, asked);
      if (controller.signal.aborted) return;
      if ("question" in written) return setQuestion({ field: "title", question: written.question, asked });
      if (form.state.values.title === before) {
        form.setFieldValue("title", written.text);
        filled("title");
      }
      titleRef.current?.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      setProblem(errorMessage(error, "The agent couldn't write a title. Write one yourself, or try again."));
    } finally {
      if (suggestion.current === controller) {
        suggestion.current = null;
        setSuggesting(false);
      }
    }
  };

  /** The agent's first description, from the title and what I noted, in the field. What I wrote is kept, to put back. */
  const improve = async (asked: FieldAsked = []) => {
    const description = form.state.values.description;
    const title = form.state.values.title.trim();
    setProblem(null);
    setQuestion(null);
    if (!title && !description.trim()) {
      setMissing((was) => new Set([...was, "title"]));
      setProblem("Write the title first, or a few notes in the description: the agent writes the description from them.");
      titleRef.current?.focus();
      return;
    }
    improvement.current?.abort();
    const controller = new AbortController();
    improvement.current = controller;
    setImproving(true);
    try {
      const written = await writeNewDescription({ title, notes: description.trim() }, controller.signal, asked);
      if (controller.signal.aborted) return;
      if ("question" in written) return setQuestion({ field: "description", question: written.question, asked });
      form.setFieldValue("description", written.text);
      // Asked again of its own version: what I wrote first is still mine.
      setMine((was) => was ?? description);
      descriptionRef.current?.focus();
    } catch (error) {
      if (controller.signal.aborted) return;
      setProblem(errorMessage(error, "The agent couldn't write the description. Try again in a minute."));
    } finally {
      if (improvement.current === controller) {
        improvement.current = null;
        setImproving(false);
      }
    }
  };

  /** Stores files for the new item, one at a time. They go to the tool once Apply creates it. */
  const addFiles = async (list: readonly File[]) => {
    setProblem(null);
    let room = ATTACHMENTS_PER_DRAFT - files.length;
    for (const file of list) {
      if (file.size > ATTACHMENT_SIZE_LIMIT) {
        setProblem(`${file.name} is larger than ${Math.round(ATTACHMENT_SIZE_LIMIT / (1024 * 1024))} MB, the most this app takes. Attach it in ${tool || "the tool"} itself.`);
        continue;
      }
      if (file.size === 0) {
        setProblem(`${file.name} is empty, and an empty file can't be attached.`);
        continue;
      }
      if (room <= 0) {
        setProblem(`A new item can carry at most ${ATTACHMENTS_PER_DRAFT} files. Attach the rest once it's in ${tool || "its tool"}.`);
        break;
      }
      room--;
      setAdding((count) => count + 1);
      try {
        const stored = await api.uploadAttachment(file);
        setFiles((current) => [...current, stored]);
      } catch (error) {
        setProblem(`${file.name} wasn't added: ${errorMessage(error, "something went wrong. Try again.")}`);
      } finally {
        setAdding((count) => count - 1);
      }
    }
  };
  const images = useDescriptionImages({
    update: (change) => form.setFieldValue("description", (text) => change(text)),
    refusal: imagesRefusal(target.system),
    onOtherFiles: (dropped) => void addFiles(dropped),
  });

  const where = target.type ? `${withArticle(target.type)} in ${tool} · ${target.project}` : "";
  const description = !where
    ? "There's no project to draft it in yet: the app hasn't synced one."
    : `Saved as a draft: ${where}. Its details open next, to fill in the rest and change the type; Apply there creates it in ${tool}.`;
  // Straight to the title.
  const focusTitle = (event: Event) => {
    event.preventDefault();
    titleRef.current?.focus();
  };
  const send = useSendKeys();

  const fields = (
    <>
      <form.Field name="title">
        {(field) => (
          <Field name="title" label="Title" missing={missing.has("title")} {...(ai ? { problem: TITLE_OR_AGENT } : {})}>
            <InputGroup data-disabled={suggesting || undefined}>
              <InputGroupInput
                id="new-title"
                ref={titleRef}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                  if (event.target.value.trim()) filled("title");
                }}
                onBlur={field.handleBlur}
                onKeyDown={(event) => {
                  // On to the description while it's empty; saving needs both.
                  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !send.pressed(event) && !form.state.values.description.trim()) {
                    event.preventDefault();
                    descriptionRef.current?.focus();
                  }
                }}
                placeholder={suggesting ? "The agent is writing a title…" : "What needs doing"}
                autoComplete="off"
                aria-invalid={missing.has("title") || undefined}
                aria-describedby={missing.has("title") ? "new-title-problem" : undefined}
              />
              {ai && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="Write the title from the description"
                    title="Let the agent write the title from the description"
                    aria-busy={suggesting || undefined}
                    disabled={suggesting}
                    onClick={() => void writeTitle()}
                  >
                    {suggesting ? <Loader2 className="animate-spin" /> : <AgentIcon className="size-4" />}
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            {question?.field === "title" && !suggesting && (
              <WrittenQuestion field="title" question={question.question} onAnswer={(answer) => void writeTitle(answered("title", answer))} onClose={() => setQuestion(null)} />
            )}
          </Field>
        )}
      </form.Field>

      <form.Field name="description">
        {(field) => (
          <Field name="description" label="Description" missing={missing.has("description")}>
            <InputGroup data-disabled={improving || undefined}>
              <InputGroupTextarea
                id="new-description"
                ref={descriptionRef}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                  if (event.target.value.trim()) filled("description");
                  // Emptied to start over: there's no wording of the agent's left to go back from.
                  else setMine(null);
                }}
                onBlur={field.handleBlur}
                {...images.handlers}
                rows={6}
                // While the agent is at it, what's there stays as it was sent.
                readOnly={improving}
                // Grows with its text up to half the window; then it scrolls.
                className="max-h-[50dvh] overflow-y-auto py-2"
                placeholder={imagesRefusal(target.system) ? "What it's about, and what done looks like. Markdown works." : "What it's about, and what done looks like. Markdown works, and you can paste or drop images."}
                aria-invalid={missing.has("description") || undefined}
                aria-describedby={missing.has("description") ? "new-description-problem" : undefined}
              />
              {descriptionAi && (
                // At the top of the field's right end, where the title has its own.
                <InputGroupAddon align="inline-end" className="self-start pt-2">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="Write the description with the agent"
                    title={improving ? "The agent is writing the description…" : "Let the agent write the description from the title and what you noted: you can put yours back"}
                    aria-busy={improving || undefined}
                    disabled={improving}
                    onClick={() => void improve()}
                  >
                    {improving ? <Loader2 className="animate-spin" /> : <AgentIcon className="size-4" />}
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            {question?.field === "description" && !improving && (
              <WrittenQuestion field="description" question={question.question} onAnswer={(answer) => void improve(answered("description", answer))} onClose={() => setQuestion(null)} />
            )}
            {mine !== null && !improving && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                The agent's description. Change it as you like, or
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-xs"
                  onClick={() => {
                    form.setFieldValue("description", mine);
                    setMine(null);
                    descriptionRef.current?.focus();
                  }}
                >
                  {mine.trim() ? "put mine back" : "empty it"}
                </Button>
              </p>
            )}
          </Field>
        )}
      </form.Field>

      {parentField && <ParentField subject={parentField} hierarchy={hierarchy} parent={parent} onChange={setParent} press={parentPress} />}

      <div className="flex flex-col gap-1.5">
        {files.length > 0 && (
          <ul aria-label="Files" className="flex flex-col gap-1">
            {files.map((file) => (
              <li key={file.id} className="flex min-w-0 items-center gap-2 rounded-md border px-2 py-1 text-sm">
                <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{fileSize(file.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Take ${file.name} out`}
                  title="Take it out of the new item"
                  onClick={() => setFiles((current) => current.filter((one) => one.id !== file.id))}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={files.length >= ATTACHMENTS_PER_DRAFT} onClick={() => fileInput.current?.click()}>
            {adding > 0 ? <Loader2 className="animate-spin" /> : <Paperclip />}
            {adding > 0 ? "Adding…" : "Add files"}
          </Button>
          <p className="text-xs text-muted-foreground">{images.uploading ? "Adding the image to the description…" : `Attached once it's in ${tool || "its tool"}.`}</p>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-label="Files for the new item"
            onChange={(event) => {
              const chosen = [...(event.target.files ?? [])];
              event.target.value = "";
              void addFiles(chosen);
            }}
          />
        </div>
      </div>

      {(problem ?? images.problem) && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {problem ?? images.problem}
        </p>
      )}
    </>
  );

  const save = (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(saving) => (
        <Button type="submit" form="new-item" disabled={saving || !where} title={send.words || undefined}>
          {saving ? "Saving the draft…" : "Save draft"}
        </Button>
      )}
    </form.Subscribe>
  );

  const body = (
    <form
      id="new-item"
      aria-label="New item"
      // No wider than the dialog, a grid that would grow with a long parent's title or file name: those are cut off instead.
      className="flex min-w-0 flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      onKeyDown={(event) => {
        if (send.pressed(event)) {
          event.preventDefault();
          void form.handleSubmit();
        }
      }}
    >
      {fields}
    </form>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Within the window however short it is; the description's own limit usually keeps it well inside. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" onOpenAutoFocus={focusTitle}>
        <DialogHeader>
          <DialogTitle>New item</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>{save}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
