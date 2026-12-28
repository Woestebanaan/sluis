/**
 * An OpenAI-compatible chat model that answers from a script (PLAN.md section 17), for
 * the agent's tests and the end-to-end tests. It streams the way llama.cpp does: thinking
 * in `delta.reasoning_content`, then tool calls or text.
 *
 * It lists two models, as the settings page asks (GET /v1/models), and says which effort levels
 * each has, and its context, the way llama.cpp's server does (GET /props?model=…;
 * docs/notes/llama-settings.md): "fake" has low, high and xhigh; "fake-unloaded" has low, medium
 * and high, and says so only when it may load the model (`autoload` isn't false). Each answer
 * ends with its count of tokens, as llama.cpp's does when asked (`stream_options.include_usage`):
 * a quarter of the request's characters, unless the script says. A script may also have it refuse
 * a request as longer than its context, as llama.cpp does.
 *
 * Run it on its own with `pnpm --filter @planner/agent fake-llm` (FAKE_LLM_PORT, default 18099).
 */
import { createServer, type Server } from "node:http";
import { FIELD_AGENTS, fieldPressPrompt, readMcpAnswer, splitQuestionNotes, splitSkillNote, WRITTEN_QUESTION } from "@planner/core";

export interface FakeMessage {
  role: string;
  content?: unknown;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export interface FakeReply {
  /** How long to think before answering, to see the "Thinking…" state. */
  delayMs?: number;
  reasoning?: string;
  text?: string;
  toolCalls?: { name: string; arguments: unknown }[];
  /** Stop as if the model reached its token limit. */
  cut?: boolean;
  /** The tokens the request is counted as, in place of a quarter of its characters. */
  promptTokens?: number;
  /** Refuse the request as longer than the context, in llama.cpp's words. */
  overflow?: boolean;
}

export type FakeScript = (messages: FakeMessage[], request: Record<string, unknown>) => FakeReply;

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join(" ") : "";

const lastUserText = (messages: FakeMessage[]) => textOf([...messages].reverse().find((m) => m.role === "user")?.content);

/** What the person asked last, without the notes the app put in front of it. */
export const lastQuestion = (messages: FakeMessage[]) => splitQuestionNotes(lastUserText(messages)).question;

/** The note on what the person had on screen when they asked last, if the app sent one. */
export const lastScreenNote = (messages: FakeMessage[]) => splitQuestionNotes(lastUserText(messages)).note;

/** The note on the memory the conversation is about, if the app sent one with the last question. */
const lastAboutNote = (messages: FakeMessage[]) => splitQuestionNotes(lastUserText(messages)).about;

/** The tool results since the person asked, newest last. */
export function toolResults(messages: FakeMessage[]): { name: string; result: unknown }[] {
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  const calls = new Map<string, string>();
  const results: { name: string; result: unknown }[] = [];
  for (const message of messages.slice(lastUser + 1)) {
    for (const call of message.tool_calls ?? []) calls.set(call.id, call.function.name);
    if (message.role === "tool") {
      let result: unknown = textOf(message.content);
      try {
        result = JSON.parse(String(result));
      } catch {
        // Left as text.
      }
      results.push({ name: calls.get(message.tool_call_id ?? "") ?? "unknown", result });
    }
  }
  return results;
}

/** How a press of a field's agent starts what it says to the model (core's field-suggestions.ts): the same for every field. */
const FIELD_PRESS_START = fieldPressPrompt("priority", { task: "", entries: [] }).slice(0, 60);

/**
 * A press of a field's agent at a field the person chooses or sets, read back from what the app
 * said to the model: the field's label, what it has now, the values it takes, the tags in use,
 * and what its memory says to do always, if anything.
 */
function fieldPressOf(messages: FakeMessage[]) {
  const system = textOf(messages.find((m) => m.role === "system")?.content);
  if (!system.startsWith(FIELD_PRESS_START)) return undefined;
  const user = textOf(messages.find((m) => m.role === "user")?.content);
  const field = /^Your field: (.+?)\. It has now: (.*)\.$/m.exec(user);
  const takes = user.slice(user.indexOf(" takes "));
  // What the person answered to its question, the last one: a JSON string, as the app wrote it.
  const answered = [...user.matchAll(/^The person answered: (".*")$/gm)].at(-1)?.[1];
  return {
    label: field?.[1] ?? "",
    now: field?.[2] ?? "",
    // The item's own words: its line of JSON after "The item:".
    item: user.split("\n")[1] ?? "",
    answered: answered ? (JSON.parse(answered) as string) : undefined,
    options: [...takes.matchAll(/^- (.+?)(?:: .*)?$/gm)].map((match) => match[1]!),
    tagsInUse: (/In use here, the most used first: (.+)\.$/m.exec(takes)?.[1] ?? "").split(", ").filter(Boolean),
    // For a parent: the kinds of item it may be, as the tools' queries name them ("epic", "feature").
    kinds: (/one that is (.+?), as the tools give it/.exec(takes)?.[1] ?? "").split(" or ").filter(Boolean).map((kind) => kind.toLowerCase()),
    always: /^- always (?:suggest )?(.+?)\.?$/im.exec(system.slice(system.indexOf("Your task for it:")))?.[1],
  };
}

type FieldPressRead = NonNullable<ReturnType<typeof fieldPressOf>>;

/** The answer to a press in the form the app asks for: a key that doesn't apply is null. */
const fieldAnswer = (answer: { value: unknown; reason: string } | { question: string } | { nothing: string }) =>
  JSON.stringify(
    "value" in answer
      ? { answer: "value", reason: answer.reason, question: null, value: answer.value }
      : "question" in answer
        ? { answer: "question", reason: null, question: answer.question, value: null }
        : { answer: "nothing", reason: answer.nothing, question: null, value: null },
  );

/**
 * What the scripted model does at a press. Parent's agent searches for items of the kinds a parent may be (epics, for a story in Jira) before it answers,
 * with the first one found that isn't the parent already (and the next one, when that was sent
 * back); at an item that says it belongs "somewhere" it asks which epic, and takes the one my
 * answer names by a word of its title. Every other field answers from what it was sent. What its memory
 * says to do "always" wins ("Always suggest Low."). Otherwise: Points asks, the end date has
 * nothing to suggest, the start date is 2 February 2026, Labels adds the most used tag the item
 * hasn't got, and a field with a list takes the first value that isn't the one it has.
 */
function fieldPressReply(press: FieldPressRead, messages: FakeMessage[], request: Record<string, unknown>): FakeReply {
  // Everything it read, also before a value was sent back to it.
  const results = toolResults(messages.filter((m) => m.role !== "user"));
  // The reading: only Parent's agent reads, once.
  if (!request.response_format) {
    if (press.label === "Parent" && results.length === 0) return { toolCalls: [{ name: "search_work_items", arguments: { kinds: press.kinds.length > 0 ? press.kinds : ["epic"] } }] };
    return { text: "I have what I need." };
  }
  if (press.always) {
    const option = press.options.find((one) => one.toLowerCase() === press.always!.toLowerCase());
    return { text: fieldAnswer({ value: press.label === "Labels" ? [press.always] : press.label === "Points" ? Number(press.always) : (option ?? press.always), reason: "You told me to, for next time." }) };
  }
  switch (press.label) {
    case "Points":
      return { text: fieldAnswer({ question: "How many points is a story like this one here?" }) };
    case "End date":
      return { text: fieldAnswer({ nothing: "Nothing in its sprint or its links points to a day." }) };
    case "Start date":
      return { text: fieldAnswer({ value: "2026-02-02", reason: "Its sprint starts then." }) };
    case "Labels": {
      const has = press.now.split(", ");
      const tag = press.tagsInUse.find((one) => !has.includes(one));
      return { text: tag ? fieldAnswer({ value: [tag], reason: "Items like it have that tag." }) : fieldAnswer({ nothing: "It has every tag in use already." }) };
    }
    case "Parent": {
      // The first epic that isn't its parent already; sent back, the one after it.
      const rows = ((results.at(-1)?.result as { rows?: { id: string; title?: string }[] } | undefined)?.rows ?? []).filter((row) => row.id !== press.now);
      // An item that says it belongs "somewhere" makes it ask, and the answer names the epic by a word of its title.
      if (press.answered !== undefined) {
        const named = rows.find((row) => row.title?.toLowerCase().includes(press.answered!.toLowerCase()));
        return { text: named ? fieldAnswer({ value: named.id, reason: "You said so." }) : fieldAnswer({ nothing: `Nothing it could go under is called anything like "${press.answered}".` }) };
      }
      if (/\bsomewhere\b/i.test(press.item)) return { text: fieldAnswer({ question: `Which ${press.kinds[0] ?? "epic"} does it belong under?` }) };
      const epic = rows[messages.filter((m) => m.role === "user" && textOf(m.content).startsWith("That value can't be used")).length];
      return { text: epic ? fieldAnswer({ value: epic.id, reason: `The first ${press.kinds[0] ?? "epic"} there is.` }) : fieldAnswer({ nothing: "No item was found to put it under." }) };
    }
    default: {
      const other = press.options.find((one) => one.toLowerCase() !== press.now.toLowerCase());
      return { text: other ? fieldAnswer({ value: other, reason: "It reads like one, from its title." }) : fieldAnswer({ nothing: "There's nothing else it could be." }) };
    }
  }
}

/** The tools a request offers, by name. */
const toolNames = (request: Record<string, unknown>): string[] =>
  (Array.isArray(request.tools) ? (request.tools as { function?: { name?: unknown } }[]) : []).flatMap((tool) => (typeof tool.function?.name === "string" ? [tool.function.name] : []));

const ITEM = /\b([A-Z][A-Z0-9]+-\d+)\b|#(\d+)/;
const itemIdIn = (text: string): string | undefined => {
  const match = ITEM.exec(text);
  return match ? (match[1] ? `jira:jira/${match[1]}` : `ado:azureDevOps/${match[2]}`) : undefined;
};
/** Every item a text names, in its order. */
const itemIdsIn = (text: string): string[] => [...text.matchAll(new RegExp(ITEM.source, "g"))].map((match) => (match[1] ? `jira:jira/${match[1]}` : `ado:azureDevOps/${match[2]}`));

/**
 * The script the end-to-end tests use. A title request answers with the description's first
 * sentence; a description to improve comes back with "teh" spelled right, a capital at the start
 * and a full stop at the end; the New item dialog's first description is "## What to do" with
 * the title and the notes after it, each as a sentence. "Make jira:jira/SHOP-1 the parent of new:dft_…" changes that draft. "Draft SHOP-14 to In Progress" drafts a state
 * change, "Open the board" opens the board, "What am I looking at?" repeats the note on
 * what's on screen, "List my items" answers with item ids and a link into the app, "Remember
 * for title: Titles are in Dutch." proposes that for the title's memory and "Forget number 1 of
 * title" proposes taking it out, "Know from now on: Sprints run two weeks." proposes that for
 * what the agent knows itself, "Change what you know, number 1: Sprints run three weeks."
 * proposes those words for its first sentence and "Forget what you know, number 1" proposes
 * taking it out, "Start Shell on SHOP-14" proposes a terminal of that kind for
 * that item while it has propose_terminal (and says terminals are off otherwise), "Check the
 * settings" (or "… for terminals") reads them, "Show the setting <id>" opens one's row, "Propose
 * the setting <id>: <value>" (the value as JSON, or as text) and "Propose a reset of <id>"
 * propose a change for my Apply, "Read the terminal <id>" asks to read its screen and then says
 * its last line, anything else
 * answers in words. After a tool result, it says what happened in one sentence.
 *
 * In a conversation about a memory (the question has the app's [About …] note) it goes by the
 * note's field, which is `knowledge` for what the agent knows: "What is this about?" repeats
 * the note and says which messages it was sent, "switch it off" and "switch it on" propose
 * that, "drop the second one" or "drop number 2" proposes taking that sentence out, and
 * anything else is proposed as a sentence to keep in mind or to know, or, for a field that has
 * no agent yet, as its task.
 *
 * A press of a field's agent at a field I choose or set answers as fieldPressReply says. In a
 * conversation such an agent started with a question, what I answer is handed to the field with
 * suggest_field, as I said it.
 */
/**
 * A look back at a conversation (look-back.ts, PLAN.md M29): what I said as "Next time, …" is a
 * sentence to keep, "Next time, the steps for NAME: …" a skill, and anything else nothing. With
 * "take your time" in the conversation it thinks for a few seconds, for what stops one.
 */
function lookBackReply(messages: FakeMessage[], request: Record<string, unknown>): FakeReply {
  if (toolResults(messages).length > 0) return { text: "Done." };
  const asked = lastUserText(messages);
  const said = [...asked.slice(asked.indexOf("<<<"), asked.lastIndexOf(">>>")).matchAll(/^The person: Next time, (?:the steps for ([\w-]+): )?(.+)$/gm)];
  const toolCalls = said.map(([, name, words]) =>
    name && toolNames(request).includes("propose_skill")
      ? { name: "propose_skill", arguments: { action: "new", name, description: `How ${name} is done.`, instructions: words, reason: "The person said so in the conversation." } }
      : { name: "remember", arguments: { action: "add", field: "knowledge", text: words, reason: "The person said so in the conversation." } },
  );
  const slowly = /take your time/i.test(asked) ? { delayMs: 4_000 } : {};
  return toolCalls.length > 0 ? { ...slowly, reasoning: "That's worth keeping.", toolCalls } : { ...slowly, text: "Nothing to keep." };
}

export const defaultScript: FakeScript = (messages, request) => {
  if (textOf(messages[0]?.content).startsWith("You look back at a conversation")) return lookBackReply(messages, request);
  // A press at a field the person chooses or sets (field.ts).
  const press = fieldPressOf(messages);
  if (press) return fieldPressReply(press, messages, request);
  // A field the person writes (writing.ts). While its memory says it may ask first (the sentence after
  // its task names "QUESTION:"), a description that says "somewhere" gets a question, once: after the
  // person's answer it writes, with the answer where "somewhere" stood.
  const written = (["title", "description", "newDescription"] as const).find((field) => messages.some((m) => m.role === "system" && textOf(m.content).startsWith(FIELD_AGENTS[field].task)));
  if (written) {
    const system = textOf(messages.find((m) => m.role === "system")?.content);
    const given = textOf(messages.find((m) => m.role === "user")?.content).trim();
    const answered = messages.some((m) => m.role === "assistant" && textOf(m.content).startsWith(WRITTEN_QUESTION));
    if (system.includes(`"${WRITTEN_QUESTION}"`) && !answered && /\bsomewhere\b/i.test(given)) return { reasoning: "It doesn't say where.", text: `${WRITTEN_QUESTION} Where does it happen?` };
    const text = answered ? given.replace(/\bsomewhere\b/i, lastUserText(messages).trim().replace(/[.!?]+$/, "")) : given;
    // The New item dialog's first description: a heading, the title as a sentence, and the notes with their spelling fixed.
    if (written === "newDescription") {
      const title = /^Title: (.*)$/m.exec(text)?.[1] ?? "";
      const notes = /(?:^|\n\n)Notes:\n([\s\S]*)$/.exec(text)?.[1] ?? "";
      const fix = (part: string) => part.trim().replace(/\bteh\b/g, "the").replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()).replace(/(?<![.!?])$/, ".");
      return { reasoning: "A first description.", text: ["## What to do", ...(title ? [fix(title)] : []), ...(notes ? [fix(notes)] : [])].join("\n\n") };
    }
    // A title: the description's first sentence, quoted the way a model might.
    if (written === "title") return { reasoning: "A short title.", text: `Title: "${text.split(/(?<=[.!?])\s|\n/)[0] ?? ""}"` };
    // A description improved: "teh" spelled right, a capital at the start and a full stop at the end, in a fence the agent takes off.
    const fixed = text.replace(/\bteh\b/g, "the").replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()).replace(/(?<![.!?])$/, ".");
    return { reasoning: "Fix the spelling.", text: `\`\`\`markdown\n${fixed}\n\`\`\`` };
  }
  const results = toolResults(messages);
  const last = results.at(-1);
  if (last) {
    const result = last.result as { drafts?: unknown[]; problems?: { message: string }[]; error?: string; rows?: unknown[]; items?: number };
    if (last.name === "propose_changes" || last.name === "propose_work_item") {
      if (result.problems) return { text: `That draft didn't work: ${result.problems[0]?.message ?? "it has a problem"}` };
      return { text: `I drafted ${result.drafts?.length ?? 0} change${result.drafts?.length === 1 ? "" : "s"}. Review and apply it in the item's details.` };
    }
    // With how many items the view shows, when the browser said (show_view's answer, PLAN.md section 14).
    if (last.name === "show_view") return { text: typeof result.items === "number" ? `I opened it for you: ${result.items} items.` : "I opened it for you." };
    if (last.name === "edit_draft") return { text: result.error ? `That didn't work: ${result.error}` : "I changed the draft. Review and apply it in the item's details." };
    if (last.name === "search_work_items") return { text: `I found ${result.rows?.length ?? 0} items.` };
    if (last.name === "suggest_field") {
      const handed = last.result as { error?: string; kind?: string; shown?: string };
      if (handed.error) return { text: `That didn't work: ${handed.error}` };
      if (handed.kind === "text") return { text: "I wrote it. It's open at the field, for you to keep or drop." };
      return { text: handed.kind === "same" ? `It's ${handed.shown} already, and that fits.` : `I suggested ${handed.shown}. Use it at the field, or don't.` };
    }
    if (last.name === "run_field_agent") {
      const run = last.result as { error?: string; label?: string; drafted?: unknown[]; asked?: { question: string }[] };
      if (run.error) return { text: `That didn't work: ${run.error}` };
      const asked = run.asked?.length ? ` It asked: ${run.asked.map((one) => one.question).join(" ")}` : "";
      return { text: `${run.label ?? "The field"}'s agent drafted ${run.drafted?.length ?? 0}. Review and apply them in the drafts.${asked}` };
    }
    // A skill (PLAN.md M29): its first line said back, or that it had it already.
    if (last.name === "load_skill") {
      const given = last.result as { error?: string; skill?: string; text?: string; note?: string };
      return { text: given.error ? `That didn't work: ${given.error}` : given.text ? `By ${given.skill}: ${given.text.split("\n")[0]}` : `${given.note}` };
    }
    if (last.name === "propose_skill") {
      const proposed = last.result as { error?: string; waits?: boolean };
      return { text: proposed.error ? `That didn't work: ${proposed.error}` : proposed.waits ? "I wrote it down. It waits for your click on Save." : "I wrote it down and saved it, as you switched asking off." };
    }
    if (last.name === "read_settings") {
      if (result.error) return { text: `I couldn't read the settings: ${result.error}` };
      const read = result as { sections?: { title: string; wrong: string[] }[]; title?: string; settings?: unknown[] };
      if (read.sections) {
        const wrong = read.sections.filter((section) => section.wrong.length > 0);
        return { text: wrong.length > 0 ? `Something is wrong in ${wrong.map((section) => section.title).join(", ")}: ${wrong[0]!.wrong[0]}` : "Nothing is wrong in the settings." };
      }
      return { text: `I read ${read.title ?? "a section"}: ${read.settings?.length ?? 0} settings.` };
    }
    if (last.name === "show_setting") return { text: result.error ? `That didn't work: ${result.error}` : "I opened it in Settings, for you to change there." };
    if (last.name === "propose_settings") {
      if (result.error) return { text: `That didn't work: ${result.error}` };
      const lines = (result as { lines?: { title: string; before: string; after: string }[] }).lines ?? [];
      return { text: `I proposed ${lines.map((line) => `${line.title}: ${line.before} → ${line.after}`).join("; ")}. It waits for your Apply.` };
    }
    if (last.name === "propose_terminal") return { text: result.error ? `That didn't work: ${result.error}` : "I proposed a terminal. It waits for your Start." };
    if (last.name === "read_terminal") {
      if (result.error) return { text: `That didn't work: ${result.error}` };
      const read = result as { status?: string; screen?: string };
      if (read.status !== "allowed" || read.screen === undefined) return { text: read.status === "declined" ? "You didn't allow it, so I didn't read it." : "Nothing was read." };
      const lines = read.screen.slice(read.screen.indexOf("<<<\n") + 4, read.screen.lastIndexOf("\n>>>")).split("\n");
      return { text: `Its last line says: ${lines.at(-1) ?? ""}` };
    }
    // A tool of an MCP server (PLAN.md M32): what it said, as the api framed it.
    const server = typeof last.result === "string" ? readMcpAnswer(last.result) : undefined;
    if (server) return { text: server.failed ? `That didn't work: ${server.said}` : `The server said: ${server.said}` };
    if (last.name === "remember") {
      const proposed = last.result as { error?: string; waits?: boolean };
      return { text: proposed.error ? `That didn't work: ${proposed.error}` : proposed.waits ? "I proposed it. It waits for your click on Save." : "Saved, as you switched asking off." };
    }
    return { text: result.error ?? "Done looking." };
  }

  const question = lastQuestion(messages);
  const about = lastAboutNote(messages);
  const aboutField = about ? /\(field (\w+)\)/.exec(about)?.[1] : undefined;
  // A conversation a field's agent started with a question (PLAN.md M30): what the person answers is
  // handed to the field as its value, as they said it. "I don't know" leaves it with nothing to suggest.
  if (about?.startsWith("[About a question from ") && aboutField) {
    const itemId = / at item (\S+) "/.exec(about)?.[1] ?? "";
    if (/^what is this about\b/i.test(question)) return { text: `About this: ${about} My tools: ${toolNames(request).join(", ")}.` };
    if (/^i don't know\b/i.test(question)) return { text: "Then I have nothing to suggest for it." };
    return { reasoning: "The person answered the field's question.", toolCalls: [{ name: "suggest_field", arguments: { field: aboutField, itemId, value: question.replace(/[.!?]+$/, ""), reason: "You said so." } }] };
  }
  if (about && aboutField) {
    const propose = (action: string, text = "", entry = 0) => ({ toolCalls: [{ name: "remember", arguments: { action, field: aboutField, text, entry, reason: "Asked for in the conversation about it." } }] });
    if (/^what is this about\b/i.test(question)) return { text: `About this: ${about} I was sent: ${messages.map((m) => m.role).join(", ")}.` };
    const turn = /^switch it (on|off)\b/i.exec(question);
    if (turn) return propose(turn[1]!.toLowerCase() === "on" ? "switch_on" : "switch_off");
    const drop = /^drop (?:the )?(first|second|third|number (\d+))\b/i.exec(question);
    if (drop) return propose("remove", "", drop[2] ? Number(drop[2]) : ["first", "second", "third"].indexOf(drop[1]!.toLowerCase()) + 1);
    return propose(about.startsWith("[About giving") ? "set_task" : "add", question);
  }
  // Skills (PLAN.md M29): one the person named is in front of the question; one to write, change or use is said as here.
  const { skill } = splitSkillNote(lastUserText(messages));
  if (skill) return { text: `By ${skill.name}, which you named: ${skill.text.split("\n")[0]}` };
  const write = /^write a skill ([\w-]+): (.+?) Steps: ([\s\S]+)$/i.exec(question);
  if (write) return { reasoning: "How a kind of task is done.", toolCalls: [{ name: "propose_skill", arguments: { action: "new", name: write[1], description: write[2], instructions: write[3], reason: "Asked for in the chat." } }] };
  const rewrite = /^in the skill ([\w-]+), (.+) becomes (.+)$/i.exec(question);
  if (rewrite) return { toolCalls: [{ name: "propose_skill", arguments: { action: "change", name: rewrite[1], find: rewrite[2], replace: rewrite[3], reason: "Asked for in the chat." } }] };
  const use = /^use the skill ([\w-]+)\b/i.exec(question);
  if (use) return toolNames(request).includes("load_skill") ? { toolCalls: [{ name: "load_skill", arguments: { name: use[1] } }] } : { text: "I have no skills." };
  if (/^which skills do you have\b/i.test(question)) {
    const told = /^The skills that are on:\n((?:- .+\n?)+)/m.exec(textOf(messages[0]?.content))?.[1];
    return { text: told ? `I have: ${[...told.matchAll(/^- ([\w-]+):/gm)].map((match) => match[1]).join(", ")}.` : "I have none." };
  }
  const id = itemIdIn(question);
  const state = /\bto ([A-Z][\w ]+?)\.?$/.exec(question)?.[1];
  if (/^draft\b/i.test(question) && id && state) {
    return {
      reasoning: "The person wants a state change drafted.",
      toolCalls: [{ name: "propose_changes", arguments: { reason: "Asked for in the chat.", ops: [{ kind: "update", itemId: id, fields: { state } }] } }],
    };
  }
  const parentOf = /^make (\S+) the parent of new:(\S+?)\.?$/i.exec(question);
  if (parentOf) {
    return { reasoning: "The new item's parent lives in its draft.", toolCalls: [{ name: "edit_draft", arguments: { draftId: parentOf[2], fields: { parentId: parentOf[1] }, remove: [], type: "", reason: "" } }] };
  }
  // A field's agent at many items (PLAN.md M30): the field as the person said it, and the items they named.
  const runAt = /^run the (\w+) agent (?:at|on|for) (.+)$/i.exec(question);
  if (runAt) return { reasoning: "The person wants that field's agent run at these.", toolCalls: [{ name: "run_field_agent", arguments: { field: runAt[1], itemIds: itemIdsIn(runAt[2]!) } }] };
  // A terminal for an item (PLAN.md M31): proposed while the agent has the tool, which it has only while terminals are on.
  const startOn = /^start (.+?) on (\S+?)\.?$/i.exec(question);
  if (startOn) {
    if (!toolNames(request).includes("propose_terminal")) return { text: "I can't propose a terminal: terminals are switched off in Settings." };
    const item = itemIdIn(startOn[2]!);
    return { reasoning: "The person wants work started in a terminal.", toolCalls: [{ name: "propose_terminal", arguments: { task: `Work on ${startOn[2]!}: make it done, and say what you changed.`, kind: startOn[1], ...(item ? { itemId: item } : {}) } }] };
  }
  // A tool of an MCP server I switched on (PLAN.md M32): the scripted server's echo, by the server's name.
  const echo = /^echo (.+) with (\S+?)\.?$/i.exec(question);
  if (echo) {
    const tool = `${echo[2]!}_echo`;
    if (!toolNames(request).includes(tool)) return { text: `I have no tool ${tool}: switch it on in Settings, under AI, MCP servers.` };
    return { reasoning: "The person wants it said back by that server.", toolCalls: [{ name: tool, arguments: { text: echo[1] } }] };
  }
  // A field's memory (PLAN.md M30): a rule to keep in mind, or one to take out by its number.
  const keep = /^remember for (\w+): (.+)$/i.exec(question);
  if (keep) return { reasoning: "A rule for that field's agent.", toolCalls: [{ name: "remember", arguments: { action: "add", field: keep[1], text: keep[2], entry: 0, reason: "Asked for in the chat." } }] };
  const forget = /^forget number (\d+) of (\w+)\.?$/i.exec(question);
  if (forget) return { toolCalls: [{ name: "remember", arguments: { action: "remove", field: forget[2], text: "", entry: Number(forget[1]), reason: "Asked for in the chat." } }] };
  // What the agent knows itself (PLAN.md M30): a sentence to know, one to say another way, or one to take out, by its number.
  const know = /^know from now on: (.+)$/i.exec(question);
  if (know) return { reasoning: "Something to know in later conversations.", toolCalls: [{ name: "remember", arguments: { action: "add", field: "knowledge", text: know[1], entry: 0, reason: "You told me in the chat." } }] };
  const changeKnown = /^change what you know, number (\d+): (.+)$/i.exec(question);
  if (changeKnown) return { toolCalls: [{ name: "remember", arguments: { action: "change", field: "knowledge", text: changeKnown[2], entry: Number(changeKnown[1]), reason: "You told me in the chat." } }] };
  const forgetKnown = /^forget what you know, number (\d+)\.?$/i.exec(question);
  if (forgetKnown) return { toolCalls: [{ name: "remember", arguments: { action: "remove", field: "knowledge", text: "", entry: Number(forgetKnown[1]), reason: "You told me in the chat." } }] };
  if (/^what am i looking at\b/i.test(question)) {
    const note = lastScreenNote(messages);
    return { text: note ? `You're looking at this: ${note}` : "I can't see what you have open." };
  }
  if (/^list my items\b/i.test(question)) {
    return {
      text: "Two of yours:\n\n* SHOP-14 — Show the delivery date on the cart page\n* #1220 — Upgrade the payment SDK to version 5\n\nBoth sit under [the graph at SHOP-1](/views/graph?focus=jira:jira/SHOP-1). Not items: UTF-8, `#1207`. In GitHub: acme/storefront#12.",
    };
  }
  // This app's own settings (PLAN.md M33): read, a section or all of them, one opened at its row, and a change proposed.
  const checkSettings = /^check the settings(?: for (\w+))?\.?$/i.exec(question);
  if (checkSettings) return { reasoning: "The settings say it.", toolCalls: [{ name: "read_settings", arguments: checkSettings[1] ? { section: checkSettings[1].toLowerCase() } : {} }] };
  const showSetting = /^show the setting (\S+?)\.?$/i.exec(question);
  if (showSetting) return { reasoning: "The person changes it there.", toolCalls: [{ name: "show_setting", arguments: { id: showSetting[1] } }] };
  const proposeSetting = /^propose the setting (\S+?): (.+?)\.?$/i.exec(question);
  if (proposeSetting) {
    const text = proposeSetting[2]!;
    let value: unknown = text;
    try {
      value = JSON.parse(text);
    } catch {
      // Words, as they are.
    }
    return { reasoning: "The person applies it.", toolCalls: [{ name: "propose_settings", arguments: { changes: [{ id: proposeSetting[1], value }], reason: `You asked for ${proposeSetting[1]} to be ${text}.` } }] };
  }
  const proposeReset = /^propose a reset of (\S+?)\.?$/i.exec(question);
  if (proposeReset) return { reasoning: "The person applies it.", toolCalls: [{ name: "propose_settings", arguments: { changes: [{ id: proposeReset[1], reset: true }], reason: `You asked for ${proposeReset[1]} to go back to its default.` } }] };
  const readTerminal = /^read the terminal (\S+?)\.?$/i.exec(question);
  if (readTerminal) return { reasoning: "Its screen says why.", toolCalls: [{ name: "read_terminal", arguments: { terminal: readTerminal[1] } }] };
  if (/^think\b/i.test(question)) return { delayMs: 1_500, reasoning: "Let me think about this for a while.", text: "Done thinking." };
  const view = /\b(graph|board|list)\b/i.exec(question)?.[1]?.toLowerCase();
  if (/^(open|show)\b/i.test(question) && view) {
    return { reasoning: "A view answers this.", toolCalls: [{ name: "show_view", arguments: { view, query: id ? {} : { sources: ["jira"] }, ...(id && view === "graph" ? { focus: id } : {}) } }] };
  }
  if (/^(find|search)\b/i.test(question)) {
    return { toolCalls: [{ name: "search_work_items", arguments: { text: question.replace(/^(find|search)( for)?\s*/i, "") } }] };
  }
  return { reasoning: "Nothing to look up.", text: "I can search work items, open views and draft changes for you to apply." };
};

function chunk(id: string, delta: Record<string, unknown>, finish: string | null = null) {
  return `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

/** The models it lists, each with the effort levels its template has. */
const EFFORT_LEVELS: Record<string, string[]> = { fake: ["low", "high", "xhigh"], "fake-unloaded": ["low", "medium", "high"] };

export interface FakeLlm {
  url: string;
  /** Every request body it got, for checking what reached the model. */
  requests: Record<string, unknown>[];
  /** The Authorization header of each of those requests, "" when there was none. */
  authorizations: string[];
  close(): Promise<void>;
}

/** The context its /props says a slot has, unless it's started with another. */
export const FAKE_CONTEXT = 131_072;

export async function startFakeLlm(options: { port?: number; script?: FakeScript; contextTokens?: number } = {}): Promise<FakeLlm> {
  const script = options.script ?? defaultScript;
  const requests: Record<string, unknown>[] = [];
  const authorizations: string[] = [];
  let counter = 0;
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (data: Buffer) => (body += data.toString()));
    request.on("end", () => void answer());
    const answer = async () => {
      const url = new URL(request.url ?? "/", "http://fake");
      if (request.method === "GET" && url.pathname.endsWith("/models")) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: Object.keys(EFFORT_LEVELS).map((id) => ({ id, object: "model" })) }));
        return;
      }
      if (request.method === "GET" && url.pathname === "/props") {
        const model = url.searchParams.get("model") ?? "";
        const levels = Object.hasOwn(EFFORT_LEVELS, model) ? EFFORT_LEVELS[model] : undefined;
        const refusal = !levels ? { code: 404, message: "model not found" } : model === "fake-unloaded" && url.searchParams.get("autoload") === "false" ? { code: 400, message: "model is not loaded" } : null;
        response
          .writeHead(refusal?.code ?? 200, { "content-type": "application/json" })
          .end(
            JSON.stringify(
              refusal
                ? { error: { ...refusal, type: "invalid_request_error" } }
                : { model_alias: model, default_generation_settings: { n_ctx: options.contextTokens ?? FAKE_CONTEXT }, chat_template_caps: { supports_reasoning_effort: true, reasoning_effort_levels: levels }, is_sleeping: false },
            ),
          );
        return;
      }
      if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Not here." } }));
        return;
      }
      const parsed = JSON.parse(body) as Record<string, unknown>;
      requests.push(parsed);
      authorizations.push(request.headers.authorization ?? "");
      const reply = script((parsed.messages as FakeMessage[]) ?? [], parsed);
      const id = `fake-${++counter}`;
      if (reply.overflow) {
        const tokens = Math.ceil(body.length / 4);
        const context = options.contextTokens ?? FAKE_CONTEXT;
        response
          .writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { code: 400, message: `request (${tokens} tokens) exceeds the available context size (${context} tokens), try increasing it`, type: "exceed_context_size_error", n_prompt_tokens: tokens, n_ctx: context } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      response.write(chunk(id, { role: "assistant", content: null }));
      if (reply.reasoning) for (const word of reply.reasoning.split(/(?<= )/)) response.write(chunk(id, { reasoning_content: word }));
      if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
      if (reply.toolCalls?.length) {
        reply.toolCalls.forEach((call, index) => {
          response.write(chunk(id, { tool_calls: [{ index, id: `call_${counter}_${index}`, type: "function", function: { name: call.name, arguments: "" } }] }));
          response.write(chunk(id, { tool_calls: [{ index, function: { arguments: JSON.stringify(call.arguments) } }] }));
        });
        response.write(chunk(id, {}, "tool_calls"));
      } else {
        for (const word of (reply.text ?? "").split(/(?<= )/)) response.write(chunk(id, { content: word }));
        response.write(chunk(id, {}, reply.cut ? "length" : "stop"));
      }
      // The count comes last, in a chunk of its own with no choices.
      const prompt = reply.promptTokens ?? Math.ceil(body.length / 4);
      const written = Math.ceil(((reply.reasoning ?? "").length + (reply.text ?? "").length + JSON.stringify(reply.toolCalls ?? []).length) / 4);
      response.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "fake", choices: [], usage: { prompt_tokens: prompt, completion_tokens: written, total_tokens: prompt + written } })}\n\n`);
      response.write("data: [DONE]\n\n");
      response.end();
    };
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    authorizations,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// Run on its own for the end-to-end tests.
if (process.argv[1]?.endsWith("fake-llm.ts")) {
  const port = Number(process.env.FAKE_LLM_PORT ?? 18099);
  void startFakeLlm({ port }).then((llm) => console.log(`fake llm on ${llm.url}`));
}
