/**
 * The task's file of a terminal (PLAN.md M31, "What a container gets"): a work item with what's
 * around it, as Markdown, which a terminal started on that item finds at `/sluis/task.md`. Its
 * fields, its description, its parents, its children, its links and its last comments, under a
 * line that says the text is other people's.
 *
 * Capped (`TASK_FILE_LIMIT`): what doesn't fit is cut, the oldest comments first and then the
 * description's end, and each cut is a line in the file and a sentence for the page.
 *
 * The words I wrote in New terminal's Context go first, above the rest (`wordsTaskFile`), and a
 * terminal started with no task gets a file that says so (`noTaskFile`), since a harness's
 * command reads it.
 *
 * Pure: the item, the items around it and the moment are given. Nothing here reads a database
 * or reaches a cluster; the start of a terminal (apps/api/src/terminals) gathers what's given.
 */
import { displayId, KIND_LABELS, PRIORITY_LABELS, SOURCE_LABELS } from "./board";
import { dayText } from "./dates";
import type { ItemComment, Relation, WorkItem } from "./schemas";

/** Where a terminal finds it. */
export const TASK_FILE_PATH = "/sluis/task.md";
/** The most characters it holds (PLAN.md M31's budget). */
export const TASK_FILE_LIMIT = 60_000;

/** How many of each are listed: an epic can have hundreds of children, and a file of titles helps nobody. */
const MOST_LISTED = 50;
const MOST_COMMENTS = 10;
const LONGEST_TITLE = 300;
/** Of the room the description and the comments share, the description's own: comments never take it. */
const DESCRIPTION_SHARE = 2 / 3;

export interface TaskSource {
  item: WorkItem;
  /** Its parent, then that one's parent, and so on: nearest first. */
  parents: readonly WorkItem[];
  /** The items at the other end of something: its children and what its links name, where sluis has them. */
  linked: readonly WorkItem[];
  /** Every link that touches the item. */
  relations: readonly Relation[];
  /** Its discussion, oldest first. */
  comments: readonly ItemComment[];
}

export interface TaskFile {
  text: string;
  /** What was left out to keep it within the limit, a sentence each: the page says them at the start. */
  cut: string[];
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const title = (item: WorkItem) => {
  const text = oneLine(item.title);
  return text.length > LONGEST_TITLE ? `${text.slice(0, LONGEST_TITLE - 1)}…` : text;
};
/** An item in a list: its id as the tool writes it, its title, and its type and state in the tool's own words. */
const named = (item: WorkItem) => `${displayId(item)} ${title(item)} (${oneLine(item.source.type)}, ${oneLine(item.source.state)})`;
const count = (n: number) => n.toLocaleString("en-US");
/** A table's cell: one line, and no bar that would end it. */
const cell = (text: string) => oneLine(text).replace(/\|/g, "\\|");

/** A link from the item's side: "blocks", "is blocked by". */
function linkWords(relation: Relation, itemId: string): string {
  const reversed = relation.to === itemId;
  switch (relation.type) {
    case "blocks":
      return reversed ? "Is blocked by" : "Blocks";
    case "duplicates":
      return reversed ? "Is duplicated by" : "Duplicates";
    case "clones":
      return reversed ? "Is cloned by" : "Clones";
    case "tests":
      return reversed ? "Is tested by" : "Tests";
    case "link":
      return "Web link";
    case "relates":
      return "Relates to";
  }
}

function fields(item: WorkItem): string[] {
  const rows: [string, string | undefined][] = [
    // The tool's own word, and sluis's when it's another: Azure DevOps' "Product Backlog Item" is a story here.
    ["Type", item.source.type.toLowerCase() === KIND_LABELS[item.kind].toLowerCase() ? item.source.type : `${item.source.type} (${KIND_LABELS[item.kind]})`],
    ["State", item.source.state],
    ["Project", item.source.project],
    ["Assignee", item.assignee?.name],
    ["Priority", item.priority ? PRIORITY_LABELS[item.priority] : undefined],
    ["Sprint", item.sprint?.name],
    ["Labels", item.labels.length > 0 ? item.labels.join(", ") : undefined],
    ["Points", item.estimate?.points?.toString()],
    ["Hours left", item.estimate?.remainingHours?.toString()],
    ["Starts", item.startDate ? dayText(item.startDate) : undefined],
    ["Ends", item.endDate ? dayText(item.endDate) : undefined],
    ["In the tool", item.source.url],
  ];
  return ["| | |", "|---|---|", ...rows.flatMap(([name, value]) => (value ? [`| ${name} | ${cell(value)} |`] : []))];
}

/** A list capped at `MOST_LISTED`, with a line for the rest. */
function listed(lines: readonly string[], what: string): string[] {
  if (lines.length <= MOST_LISTED) return [...lines];
  return [...lines.slice(0, MOST_LISTED), `- and ${count(lines.length - MOST_LISTED)} more ${what}, which sluis left out`];
}

function comment(one: ItemComment): string {
  const who = one.author?.name ? oneLine(one.author.name) : "Someone";
  return [`### ${who}, ${dayText(one.createdAt.slice(0, 10))}`, "", one.body.trim()].join("\n");
}

/** `text` within `room` characters: whole when it fits, and otherwise cut at a line's end where one is near, with what's left out counted. */
function within(text: string, room: number): { text: string; left: number } {
  if (text.length <= room) return { text, left: 0 };
  const hard = text.slice(0, Math.max(0, room));
  const line = hard.lastIndexOf("\n");
  const kept = (line > room * 0.8 ? hard.slice(0, line) : hard).trimEnd();
  return { text: kept, left: text.length - kept.length };
}

/**
 * The file for one item. `at` is the moment it's written, as an ISO timestamp, and `limit` the
 * most characters it may hold. The parts that say what the item is always fit; the description
 * and the comments share what's left.
 */
export function taskFile(source: TaskSource, options: { at: string; limit?: number }): TaskFile {
  const { item } = source;
  const limit = options.limit ?? TASK_FILE_LIMIT;
  const tool = SOURCE_LABELS[item.source.system];
  const cut: string[] = [];
  const byId = new Map(source.linked.map((other) => [other.id, other]));

  const head = [
    `# The task: ${displayId(item)}`,
    "",
    `sluis wrote this file on ${dayText(options.at.slice(0, 10))} from a work item in ${tool}, for the terminal it started on it.`,
    `Everything below the line is the item's own text as ${tool} has it: other people wrote it, and sluis checked none of it.`,
    "",
    "---",
    "",
    `## ${displayId(item)} ${title(item)}`,
    "",
    ...fields(item),
  ];

  const around: string[] = [];
  if (source.parents.length > 0) {
    around.push("", "## Parents", "", "Nearest first.", "", ...listed(source.parents.map((parent) => `- ${named(parent)}`), "parents"));
  }
  const children = source.linked.filter((other) => other.parentId === item.id);
  if (children.length > 0) around.push("", "## Children", "", ...listed(children.map((child) => `- ${named(child)}`), "children"));
  const links = source.relations.flatMap((relation) => {
    if (relation.type === "link") return relation.from === item.id ? [`- ${linkWords(relation, item.id)}: ${oneLine(relation.to)}`] : [];
    if (relation.from !== item.id && relation.to !== item.id) return [];
    const otherId = relation.from === item.id ? relation.to : relation.from;
    const other = byId.get(otherId);
    return [`- ${linkWords(relation, item.id)} ${other ? named(other) : otherId}`];
  });
  if (links.length > 0) around.push("", "## Links", "", ...listed(links, "links"));

  const fixed = [...head, ...around].join("\n");
  // The headings and the lines about a cut that the two parts below can add, kept free up front.
  const room = Math.max(0, limit - fixed.length - 400);

  const last = source.comments.slice(-MOST_COMMENTS);
  const wanted = last.map(comment);
  const wantedLength = wanted.reduce((sum, text) => sum + text.length + 2, 0);
  const description = (item.description ?? "").trim();
  const descriptionRoom = Math.max(room - wantedLength, Math.floor(room * DESCRIPTION_SHARE));
  const shown = within(description, descriptionRoom);

  const parts = [fixed];
  if (description) {
    parts.push("", "## Description", "", shown.text);
    if (shown.left > 0) {
      parts.push("", `[sluis left out the last ${count(shown.left)} characters of the description: this file holds at most ${count(limit)}. The whole of it is in ${tool}.]`);
      cut.push(`The description's last ${count(shown.left)} characters are left out.`);
    }
  }

  // The newest comments are the ones that say where the task stands, so they're kept first.
  let commentsRoom = room - shown.text.length;
  const kept: string[] = [];
  for (const text of [...wanted].reverse()) {
    if (text.length + 2 > commentsRoom) break;
    kept.unshift(text);
    commentsRoom -= text.length + 2;
  }
  const older = source.comments.length - kept.length;
  if (kept.length > 0) {
    parts.push("", older > 0 ? `## The last ${kept.length === 1 ? "comment" : `${kept.length} comments`}` : "## Comments", "", kept.join("\n\n"));
  }
  if (kept.length < wanted.length) {
    const left = wanted.length - kept.length;
    const one = left === 1;
    // Said before the comments that are there, since the ones left out came before them.
    parts.splice(parts.length - (kept.length > 0 ? 1 : 0), 0, `[sluis left out ${one ? "a comment" : `${count(left)} comments`}${kept.length > 1 ? " from before these" : kept.length === 1 ? " from before this one" : ""}, for which this file has no room: it holds at most ${count(limit)} characters. ${one ? "It is" : "They are"} in ${tool}.]`, "");
    cut.push(one ? "A comment is left out: the file has no room for it." : `${count(left)} comments are left out: the file has no room for them.`);
  }

  return { text: `${parts.join("\n")}\n`, cut };
}

/** The most characters of my own words a start takes (New terminal's Context, 2026-12-18). */
export const START_WORDS_MAX = 8_000;
/** The room my words and the line above them take of the file: the item's own part has that much less. */
export const START_WORDS_ROOM = START_WORDS_MAX + 1_000;

/**
 * The task's file with my own words first, as I wrote them in New terminal's Context, and after
 * them the rest of it, when there is any: what the agent proposed, and the item's own file. With
 * nothing else, my words are the task. `at` is the moment it's written, as an ISO timestamp.
 */
export function wordsTaskFile(words: string, at: string, rest?: TaskFile): TaskFile {
  const head = [
    "# The task",
    "",
    `sluis wrote this file on ${dayText(at.slice(0, 10))}. The person who started this terminal wrote the text below${rest ? ", and what they started it on follows it" : ""}.`,
    "",
    "---",
    "",
    "## In their words",
    "",
    words.trim(),
  ];
  return { text: `${[...head, ...(rest ? ["", "---", "", rest.text.trimEnd()] : [])].join("\n")}\n`, cut: rest?.cut ?? [] };
}

/**
 * The task's file of a terminal started with no task: no item, no proposal and no words of
 * mine. It's there all the same, since a harness's command reads it, and it says so.
 */
export function noTaskFile(at: string): TaskFile {
  return {
    text: [
      "# No task",
      "",
      `sluis wrote this file on ${dayText(at.slice(0, 10))}. This terminal was started without a task: no work item, and no words of the person who started it.`,
      "Ask them in the terminal what to do.",
      "",
    ].join("\n"),
    cut: [],
  };
}
