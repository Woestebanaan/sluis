/**
 * The tools in use, and what the app says while only some of the tools it knows are (PLAN.md
 * M40, part 2: "One tool alone"). A tool is in use once it's connected on the settings page or
 * items of it are here. The app speaks only of those: with one in use it names no tool beside
 * an item, and calls things by that tool's own words.
 */
import { SOURCE_LABELS, SOURCE_ORDER } from "./board";
import { SOURCE_SLOT, sourceSchema, type Relation, type Source } from "./schemas";
import type { Connections } from "./settings-values";
import { TOOLS, type ToolDescription } from "./tools";
import { listWords } from "./words";

/**
 * The tools in use, in the app's order: those connected (settings-values.ts, connectedTools)
 * and those `withItems`, the tools that projects in the database are of. So the sample data's
 * tools are in use with nothing connected, and a tool I disconnected is while its items are
 * still here.
 */
export function toolsInUse(connections: Connections, withItems: Iterable<Source>): Source[] {
  const here = new Set(withItems);
  return sourceSchema.options.filter((tool) => connections[SOURCE_SLOT[tool]] !== null || here.has(tool)).sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);
}

/** Whether a tool is worth naming beside an item: only while items of more than one can be side by side. */
export const tellsToolsApart = (inUse: readonly Source[]): boolean => inUse.length > 1;

/** The tools a sentence is about: those in use, or every tool sluis knows while none is, so what's said holds whichever comes. */
export function toolsToSpeakOf(inUse: readonly Source[]): readonly Source[] {
  return inUse.length > 0 ? inUse : [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);
}

/** The kinds of link in the order a sentence lists them, with the word for one that isn't its name. */
const LINKS_IN_WORDS: readonly (readonly [Relation["type"], string])[] = [["blocks", "blocks"], ["relates", "relates"], ["duplicates", "duplicates"], ["clones", "clones"], ["tests", "tests"], ["link", "web links"]];

/**
 * The kinds of link the tools spoken of have, in a sentence: "blocks, relates, duplicates,
 * clones (Jira only), tests (Azure DevOps only) and web links (not GitHub)". A kind not every
 * one has names the few that do, or the fewer that don't; one that none has is left out.
 */
export function linkTypesInWords(inUse: readonly Source[]): string {
  const tools = toolsToSpeakOf(inUse);
  const names = (some: readonly Source[]) => listWords(some.map((tool) => SOURCE_LABELS[tool]), "and");
  return listWords(
    LINKS_IN_WORDS.flatMap(([type, word]) => {
      const have = tools.filter((tool) => TOOLS[tool].links.types.includes(type));
      const lack = tools.filter((tool) => !have.includes(tool));
      if (have.length === 0) return [];
      if (lack.length === 0) return [word];
      return [lack.length < have.length ? `${word} (not ${names(lack)})` : `${word} (${names(have)} only)`];
    }),
    "and",
  );
}

/**
 * The tools in use in a sentence: "Jira and GitHub" about every one, "Jira or GitHub" about
 * whichever, "Jira" alone. Every tool sluis knows while none is in use: a sentence about what
 * changes nothing in them holds for all.
 */
export function toolsInWords(inUse: readonly Source[], joiner: "and" | "or"): string {
  return listWords(toolsToSpeakOf(inUse).map((tool) => SOURCE_LABELS[tool]), joiner);
}

/** The tools' own word for something where all in use share one; `mixed` where they differ, or none is in use. */
function sharedWord(inUse: readonly Source[], pick: (tool: ToolDescription) => string, mixed: string): string {
  const words = new Set(inUse.map((tool) => pick(TOOLS[tool])));
  const [only] = words;
  return words.size === 1 && only !== undefined ? only : mixed;
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** "Sprint", or "Iteration" where every tool in use calls it that, as a heading. */
export const sprintHeading = (inUse: readonly Source[]): string => capital(sharedWord(inUse, (tool) => tool.words.sprint, "sprint"));
