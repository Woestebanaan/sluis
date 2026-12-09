/**
 * The questions the agent's empty conversation offers (PLAN.md section 15, "Agent sidebar"):
 * general ones, and while the screen is shared with the agent (the eye before the message box),
 * about the item selected in the details, or else the page that's open. So they show what the
 * eye lets the agent see. Each names its item, so the agent knows which.
 */
import { displayId, isTempId, type ScreenPage, type WorkItem } from "@planner/core";

/** The most examples shown at once. */
const MOST = 4;

export interface ExamplesFor {
  /** The item in the details, once it has loaded. */
  item?: WorkItem | undefined;
  /** The page that's open, if it's one the agent has words for (lib/screen.ts). */
  page?: ScreenPage | null | undefined;
  /** Whether duplicate detection is on (Settings, under AI): off, the agent has nothing to find them with. */
  duplicates?: boolean | undefined;
}

export interface AgentExamples {
  /** What the examples are about, above them: "About SHOP-14". None for the general ones. */
  about?: string;
  questions: string[];
}

/** What's still to make under each kind, as the agent would draft it. */
const BELOW: Partial<Record<WorkItem["kind"], string>> = { epic: "features or stories", feature: "stories", story: "tasks", bug: "tasks" };

function forItem(item: NonNullable<ExamplesFor["item"]>, duplicates: boolean): AgentExamples {
  // A draft item has no id in its tool yet: its title says which.
  if (isTempId(item.id)) {
    const name = `the draft "${item.title}"`;
    return { about: "About this draft", questions: [`Improve the title and description of ${name}`, `Add acceptance criteria to ${name}`, `Which parent fits ${name}?`] };
  }
  const name = displayId(item);
  const below = BELOW[item.kind];
  const done = item.status === "done";
  const questions = [
    item.kind === "epic" || item.kind === "feature" ? `What's under ${name}, and what's still open?` : `Summarize ${name}: where it stands and what blocks it`,
    ...(below && !done ? [`Draft the ${below} ${name} still needs`] : []),
    ...(done ? [] : [item.description?.trim() ? `Improve the description of ${name}` : `Draft a description for ${name}`]),
    ...(duplicates ? [`Is ${name} tracked twice?`] : []),
    `Show ${name} and what's around it on the graph`,
  ];
  return { about: `About ${name}`, questions: questions.slice(0, MOST) };
}

const GENERAL = ["What am I working on this sprint?", "Which items are blocked?", "Which open items have no assignee?"];

const FOR_PAGE: Record<ScreenPage, string> = {
  graph: "Which epics have nothing in progress?",
  board: "Show a board of what's in progress, by assignee",
  list: "List the open bugs, highest priority first",
  plan: "Which items are past their end date and not done?",
  activity: "Which drafts are waiting for me, and what would they change?",
};

export function agentExamples({ item, page, duplicates = false }: ExamplesFor): AgentExamples {
  if (item) return forItem(item, duplicates);
  return { questions: [...(page ? [FOR_PAGE[page]] : []), ...GENERAL].slice(0, MOST) };
}
