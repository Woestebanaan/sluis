/**
 * The agent's tool calls as short steps in its answer ("Searched 12 items", "Drafted 3
 * changes" with a link to the item): what it did, not how (PLAN.md section 15). A change it
 * proposed to a field's memory is a step too, and shows whole under the answer
 * (memoryChangeIdsOf; memory-change.tsx). What it handed a field in a conversation that field's
 * agent started with a question is one as well, with the way to the item (suggest_field). A run
 * of a field's agent at many items says how far it got while it runs, and then what it drafted,
 * with the way to the drafts (run_field_agent). A terminal it proposed is a step too, and shows
 * whole under the answer with Start… and Don't start (terminalProposalIdsOf; PLAN.md M31), and a
 * change to the settings with Apply and Don't apply (settingsProposalIdsOf; M33). A read of a
 * terminal's screen it asked for says how it went, and its card under the answer has my Allow
 * this once (read_terminal; M33). A
 * skill it read is a step, and one it wrote too, shown whole under the answer (skillChangeIdsOf; M29). A
 * call of a tool of an MCP server I added is a step that says whose tool it was and whether it
 * failed, with what was sent on a click (PLAN.md M32): what came back is the model's to read.
 */
import {
  FIELD_AGENTS,
  fieldNameSchema,
  fieldRunSchema,
  fieldSuggestionSchema,
  isSettingId,
  isTempId,
  newItemId,
  readMcpAnswer,
  SETTING_SECTION_LABELS,
  SETTINGS,
  showViewInputSchema,
  SLUIS_TOOL_NAMES,
  viewSpecFromInput,
  type FieldRunProgress,
  type QueryNames,
} from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { Link } from "@tanstack/react-router";
import { BookMarked, Check, CircleDashed, Eye, Hash, NotebookPen, Plug, Search, Settings, Sparkles, SquareTerminal, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { FocusLink } from "@/lib/details";
import { shortId as shortItemId } from "@/lib/format";
import { isListSection, partSearch, sectionOf, settingsSearch, type SettingsSection } from "@/lib/settings-sections";
import { toSearch, VIEW_LABELS } from "@/lib/view-spec";
import { cn } from "@/lib/utils";

export type Part = UIMessage["parts"][number];
export type ToolCall = Extract<Part, { type: "tool-call" }>;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortId = (id: unknown) => (typeof id === "string" ? shortItemId(id) : "an item");

function parsedArgs(call: ToolCall): Record<string, unknown> {
  if (call.input && typeof call.input === "object") return call.input as Record<string, unknown>;
  try {
    return JSON.parse(call.arguments) as Record<string, unknown>;
  } catch {
    return {};
  }
}

interface Step {
  icon: ReactNode;
  text: string;
  /** A view to open again, or an item to open in the details. */
  link?: { label: string } & ({ to: string; search?: Record<string, unknown> } | { focusId: string });
  tone?: "problem";
  /** What a call of an MCP server's tool was sent, shown on a click. */
  sent?: string;
}

/**
 * One tool call in words: what the agent did, not how. `names`: the people and sprints a view's
 * conditions may name. `progress`: how far a run of a field's agent has got, while it runs.
 * `servers`: the names of the MCP servers I added, to tell whose a call is before it answered.
 */
export function stepOf(call: ToolCall, names?: QueryNames, progress?: FieldRunProgress, servers?: readonly string[]): Step {
  const running = call.state !== "complete" && call.state !== "error" && call.output === undefined;
  const output = (call.output ?? {}) as Record<string, unknown>;
  const args = parsedArgs(call);
  if (!SLUIS_TOOL_NAMES.includes(call.name)) return serverStep(call, args, running, servers);
  const problem = typeof output.error === "string" ? output.error : undefined;
  if (problem) return { icon: <TriangleAlert />, text: problem, tone: "problem" };
  switch (call.name) {
    case "search_work_items":
      return { icon: <Search />, text: running ? "Searching…" : `Searched: ${plural((output.rows as unknown[] | undefined)?.length ?? 0, "item")}${output.truncated ? ", and more" : ""}` };
    case "count_work_items": {
      if (running) return { icon: <Hash />, text: "Counting…" };
      const groups = (output.groups as unknown[] | undefined)?.length ?? 0;
      const total = typeof output.totalItems === "number" ? output.totalItems : 0;
      return { icon: <Hash />, text: `Counted: ${plural(total, "item")}${groups > 0 ? `, in ${plural(groups, "group")}${output.truncated ? " and more" : ""}` : ""}` };
    }
    case "get_work_item":
      return { icon: <Eye />, text: running ? `Looking at ${shortId(args.id)}…` : `Looked at ${shortId(args.id)}` };
    case "traverse":
      return { icon: <Eye />, text: running ? `Looking around ${shortId(args.id)}…` : `Looked around ${shortId(args.id)}: ${plural((output.nodes as unknown[] | undefined)?.length ?? 0, "item")}` };
    case "analyze_item":
      return { icon: <Search />, text: running ? `Scanning ${shortId(args.id)} for duplicates…` : `Scanned ${shortId(args.id)}: ${plural((output.candidates as unknown[] | undefined)?.length ?? 0, "possible duplicate")}` };
    case "propose_changes":
    case "propose_work_item": {
      if (running) return { icon: <CircleDashed />, text: "Drafting…" };
      const problems = output.problems as { message: string }[] | undefined;
      if (problems) return { icon: <TriangleAlert />, text: `The draft had ${plural(problems.length, "problem")}; the agent can fix it`, tone: "problem" };
      const drafts = (output.drafts as { id?: unknown }[] | undefined) ?? [];
      const focusId = call.name === "propose_work_item" ? newItemOf(drafts) : oneItemOf(args);
      return {
        icon: <CircleDashed />,
        text: call.name === "propose_work_item" ? "Drafted a new item" : `Drafted ${plural(drafts.length, "change")}`,
        ...(focusId ? { link: { focusId, label: "Open" } } : {}),
      };
    }
    case "list_drafts": {
      if (running) return { icon: <Eye />, text: "Looking at the drafts that wait…" };
      const waiting = (output.drafts as unknown[] | undefined)?.length ?? 0;
      return { icon: <Eye />, text: `Looked at the drafts that wait: ${waiting}${output.truncated ? ", and more" : ""}` };
    }
    case "edit_draft": {
      if (running) return { icon: <CircleDashed />, text: "Changing a draft…" };
      const draft = output.draft as { itemId?: unknown } | undefined;
      return { icon: <CircleDashed />, text: "Changed a draft", ...(typeof draft?.itemId === "string" ? { link: { focusId: draft.itemId, label: "Open" } } : {}) };
    }
    case "show_view": {
      const input = showViewInputSchema.safeParse(args);
      let spec: ReturnType<typeof viewSpecFromInput> | undefined;
      try {
        spec = input.success ? viewSpecFromInput(input.data, names) : undefined;
      } catch {
        spec = undefined;
      }
      const label = spec ? VIEW_LABELS[spec.view].toLowerCase() : "view";
      return {
        icon: <Eye />,
        text: running ? `Opening the ${label}…` : `Opened the ${label}`,
        ...(spec ? { link: { to: `/views/${spec.view}`, search: toSearch(spec), label: "Open again" } } : {}),
      };
    }
    case "remember": {
      const label = typeof output.label === "string" ? output.label : undefined;
      if (args.action === "show" || Array.isArray(output.memories)) {
        const shown = (output.memories as { label?: unknown }[] | undefined) ?? [];
        const one = shown.length === 1 && typeof shown[0]?.label === "string" ? shown[0].label : undefined;
        return { icon: <NotebookPen />, text: running ? "Looking at the memories…" : one ? `Looked at ${one}'s memory` : "Looked at the memories" };
      }
      if (running) return { icon: <NotebookPen />, text: "Proposing a change to a memory…" };
      // What the agent knows itself isn't a field's: said as its own.
      const whose = output.field === "knowledge" ? "the general knowledge" : `${label ?? "a field"}'s memory`;
      return { icon: <NotebookPen />, text: output.waits === false ? `Changed ${whose}` : `Proposed a change to ${whose}`, link: { to: "/memories", ...(typeof output.field === "string" ? { search: { memory: output.field } } : {}), label: "Memories" } };
    }
    case "load_skill": {
      const name = typeof output.skill === "string" ? output.skill : typeof args.name === "string" ? args.name : "a skill";
      const what = typeof args.file === "string" && args.file ? `${args.file} of the skill ${name}` : `the skill ${name}`;
      // Nothing in it: the conversation had it already.
      return { icon: <BookMarked />, text: running ? `Reading ${what}…` : output.text === "" ? `Goes by ${what}, read earlier` : `Read ${what}` };
    }
    case "propose_skill": {
      if (running) return { icon: <BookMarked />, text: "Writing a skill…" };
      const name = typeof output.skill === "string" ? output.skill : "";
      const what = output.op === "new" ? `a new skill: ${name}` : `a change to the skill ${name}`;
      return { icon: <BookMarked />, text: output.waits === false ? `Saved ${what}` : `Proposed ${what}`, link: { to: "/settings", search: partSearch("ai", "skills"), label: "Open" } };
    }
    case "propose_terminal": {
      if (running) return { icon: <SquareTerminal />, text: "Proposing a terminal…" };
      const kind = typeof output.kind === "string" ? output.kind : typeof args.kind === "string" ? args.kind : "a";
      return { icon: <SquareTerminal />, text: `Proposed a ${kind} terminal${typeof output.item === "string" ? ` for ${shortId(output.item)}` : ""}: it waits for your Start` };
    }
    case "read_terminal": {
      // The card under the answer has my Allow this once; the step says how it went (PLAN.md M33).
      if (running) return { icon: <SquareTerminal />, text: "Asking to read a terminal's screen: it waits for your answer below" };
      const name = typeof output.terminal === "string" ? output.terminal : "a terminal";
      const lines = typeof output.lines === "number" ? output.lines : 0;
      if (output.status === "allowed") return { icon: <SquareTerminal />, text: typeof output.screen === "string" ? `Read the screen of ${name}: ${plural(lines, "line")}` : `Allowed to read the screen of ${name}, but nothing was read` };
      if (output.status === "declined") return { icon: <SquareTerminal />, text: `Asked to read the screen of ${name}: not allowed` };
      if (output.status === "unanswered") return { icon: <SquareTerminal />, text: `Asked to read the screen of ${name}: not answered` };
      return { icon: <SquareTerminal />, text: `Asked to read the screen of ${name}: stopped` };
    }
    case "read_settings": {
      // The settings this app has, read as the settings page shows them (PLAN.md M33).
      const section = typeof args.section === "string" && isListSection(args.section as SettingsSection) ? (args.section as SettingsSection) : undefined;
      const title = section ? SETTING_SECTION_LABELS[section as keyof typeof SETTING_SECTION_LABELS] : undefined;
      if (running) return { icon: <Settings />, text: title ? `Reading the settings: ${title}…` : "Reading the settings…" };
      return { icon: <Settings />, text: title ? `Read the settings: ${title}` : "Read the settings", link: { to: "/settings", search: section ? settingsSearch(section) : {}, label: "Open" } };
    }
    case "show_setting": {
      const id = typeof args.id === "string" && isSettingId(args.id) ? args.id : undefined;
      const title = id ? SETTINGS[id].title : "a setting";
      if (running) return { icon: <Settings />, text: `Opening ${title} in Settings…` };
      if (!id || output.error) return { icon: <Settings />, text: "Couldn't open that setting", tone: "problem" };
      return { icon: <Settings />, text: `Opened ${title} in Settings`, link: { to: "/settings", search: settingsSearch(sectionOf(id), id), label: "Open again" } };
    }
    case "propose_settings": {
      // The card under the answer has the lines and my Apply; the step says only that it's there.
      if (running) return { icon: <Settings />, text: "Proposing a change to the settings…" };
      const lines = Array.isArray(output.lines) ? output.lines.length : 0;
      return { icon: <Settings />, text: lines === 1 ? "Proposed a change to a setting: it waits for your Apply" : `Proposed a change to ${lines} settings: it waits for your Apply` };
    }
    case "suggest_field": {
      if (running) return { icon: <Sparkles />, text: "Handing a field its value…" };
      const handed = fieldSuggestionSchema.safeParse(output);
      if (!handed.success) return { icon: <Sparkles />, text: "Handed a field its value" };
      const { field, itemId } = handed.data;
      const { label } = FIELD_AGENTS[field];
      const at = isTempId(itemId) ? "the new item" : shortItemId(itemId);
      const link = { link: { focusId: itemId, label: "Open the item" } };
      if (handed.data.kind === "same") return { icon: <Sparkles />, text: `${label} of ${at} is ${handed.data.shown} already`, ...link };
      if (handed.data.kind === "text") return { icon: <Sparkles />, text: `Wrote ${field === "title" ? "a title" : "a description"} for ${at}: it's open at the field`, ...link };
      return { icon: <Sparkles />, text: `Suggested ${handed.data.shown} for ${label} of ${at}: use it at the field`, ...link };
    }
    case "run_field_agent": {
      const named = fieldNameSchema.safeParse(args.field);
      const label = named.success ? `${FIELD_AGENTS[named.data].label}'s agent` : "a field's agent";
      const given = Array.isArray(args.itemIds) ? args.itemIds.length : 0;
      if (running) return { icon: <Sparkles />, text: progress ? `Running ${label}: ${progress.done} of ${progress.total}…` : `Running ${label} at ${plural(given, "item")}…` };
      const run = fieldRunSchema.safeParse(output);
      if (!run.success) return { icon: <Sparkles />, text: `Ran ${label}` };
      const { drafted, asked, nothing, failed, notRun, total } = run.data;
      const parts = [
        `drafted ${drafted.length}`,
        ...(asked.length > 0 ? [`${asked.length} ${asked.length === 1 ? "question" : "questions"}`] : []),
        ...(nothing.length > 0 ? [`${nothing.length} with nothing to suggest`] : []),
        ...(failed.length > 0 ? [`${failed.length} failed`] : []),
        ...(notRun.length > 0 ? [`${notRun.length} not run`] : []),
      ];
      const [only] = drafted;
      const link: Step["link"] = drafted.length === 1 && only ? { focusId: only.itemId, label: "Open" } : drafted.length > 1 ? { to: "/activity", label: "See the drafts" } : undefined;
      return { icon: <Sparkles />, text: `Ran ${run.data.label}'s agent at ${plural(total, "item")}: ${parts.join(", ")}`, ...(link ? { link } : {}) };
    }
    default:
      return { icon: <Check />, text: call.name };
  }
}

/** Whether a call is of a tool of an MCP server I added: any that isn't one of sluis's own. */
export const isServerCall = (call: ToolCall) => !SLUIS_TOOL_NAMES.includes(call.name);

/**
 * A call of an MCP server's tool: whose it was from what came back, or while it runs from the
 * servers' names (the longest that the tool's name starts with); its name alone without either.
 */
function serverStep(call: ToolCall, args: Record<string, unknown>, running: boolean, servers: readonly string[] = []): Step {
  const answer = typeof call.output === "string" ? readMcpAnswer(call.output) : undefined;
  const server = answer?.server ?? [...servers].sort((a, b) => b.length - a.length).find((name) => call.name.startsWith(`${name}_`));
  const tool = answer?.tool ?? (server ? call.name.slice(server.length + 1) : undefined);
  const who = server && tool ? `${server}'s ${tool}` : call.name;
  const sent = Object.keys(args).length > 0 ? { sent: JSON.stringify(args, null, 2) } : {};
  const problem = call.output && typeof call.output === "object" && typeof (call.output as { error?: unknown }).error === "string" ? String((call.output as { error: string }).error) : undefined;
  if (running) return { icon: <Plug />, text: `Using ${who}…`, ...sent };
  if (problem) return { icon: <TriangleAlert />, text: `${who} failed: ${firstLine(problem)}`, tone: "problem", ...sent };
  if (answer?.notOn) return { icon: <TriangleAlert />, text: `${who} isn't switched on`, tone: "problem", ...sent };
  if (answer?.failed) return { icon: <TriangleAlert />, text: `${who} failed: ${firstLine(answer.said)}`, tone: "problem", ...sent };
  return { icon: <Plug />, text: `Used ${who}`, ...sent };
}

/** A failure's first line, short enough for a step. */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 160 ? `${line.slice(0, 159)}…` : line || "it said nothing more";
}

/** The changes to a memory these calls proposed, by the ids the api gave them, in the order they were made. */
export function memoryChangeIdsOf(calls: readonly ToolCall[]): string[] {
  return calls.flatMap((call) => {
    const output = call.name === "remember" && call.output && typeof call.output === "object" ? (call.output as Record<string, unknown>) : {};
    return typeof output.id === "string" && typeof output.waits === "boolean" ? [output.id] : [];
  });
}

/** The skills these calls wrote or changed, by the ids the api gave the changes, in the order they were made. */
export function skillChangeIdsOf(calls: readonly ToolCall[]): string[] {
  return calls.flatMap((call) => {
    const output = call.name === "propose_skill" && call.output && typeof call.output === "object" ? (call.output as Record<string, unknown>) : {};
    return typeof output.id === "string" && typeof output.waits === "boolean" ? [output.id] : [];
  });
}

/** The changes to the settings the agent proposed in these steps (PLAN.md M33), by the ids the tool answered with. */
export function settingsProposalIdsOf(calls: readonly ToolCall[]): string[] {
  return calls.flatMap((call) => {
    const output = call.name === "propose_settings" && call.output && typeof call.output === "object" ? (call.output as Record<string, unknown>) : {};
    return typeof output.id === "string" && output.id.startsWith("spr_") ? [output.id] : [];
  });
}

/** The terminals these calls proposed, by the ids the api gave them, in the order they were made. */
export function terminalProposalIdsOf(calls: readonly ToolCall[]): string[] {
  return calls.flatMap((call) => {
    const output = call.name === "propose_terminal" && call.output && typeof call.output === "object" ? (call.output as Record<string, unknown>) : {};
    return typeof output.id === "string" && output.id.startsWith("tpr_") ? [output.id] : [];
  });
}

/** The draft item propose_work_item made, by the id the api gave it. */
const newItemOf = (drafts: { id?: unknown }[]) => (drafts.length === 1 && typeof drafts[0]?.id === "string" ? newItemId(drafts[0].id) : undefined);

/** The one item a propose_changes call is about, when it's about one; a link's `from` end counts. */
function oneItemOf(args: Record<string, unknown>): string | undefined {
  const ops = Array.isArray(args.ops) ? (args.ops as { itemId?: unknown; from?: unknown }[]) : [];
  const ids = new Set(ops.map((op) => (typeof op.itemId === "string" ? op.itemId : typeof op.from === "string" ? op.from : "")));
  const [only] = ids;
  return ids.size === 1 && only ? only : undefined;
}

const STEP_LINK = "font-medium text-foreground underline underline-offset-2 hover:no-underline";

export function StepLine({ step }: { step: Step }) {
  return (
    <li className={cn("flex items-start gap-1.5 text-xs text-muted-foreground [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0", step.tone === "problem" && "text-amber-700 dark:text-amber-400")}>
      {step.icon}
      <div className="min-w-0">
        {step.text}
        {step.link && (
          <>
            {" "}
            {"focusId" in step.link ? (
              <FocusLink id={step.link.focusId} className={STEP_LINK}>
                {step.link.label}
              </FocusLink>
            ) : (
              <Link to={step.link.to} search={step.link.search} className={STEP_LINK}>
                {step.link.label}
              </Link>
            )}
          </>
        )}
        {step.sent && (
          <details className="mt-0.5">
            <summary className="w-fit cursor-pointer select-none underline underline-offset-2 hover:no-underline">What was sent</summary>
            <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] break-all whitespace-pre-wrap text-foreground">{step.sent}</pre>
          </details>
        )}
      </div>
    </li>
  );
}
