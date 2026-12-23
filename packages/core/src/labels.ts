/**
 * Tags (Azure DevOps) and labels (Jira), `WorkItem.labels` (PLAN.md M17): what each tool allows
 * in one, what the screen calls them, and how a draft's tags meet the item as it is when the draft
 * is applied. What the tools allow is in docs/notes/tags.md.
 */
import { z } from "zod";
import { SOURCE_LABELS } from "./board";
import { sourceSchema, type Source } from "./schemas";
import type { BoardSnapshot } from "./sync";

/** What the tool calls them: "Tags" in Azure DevOps, "Labels" in Jira and GitHub. */
export const LABELS_WORD: Record<Source, { one: string; many: string }> = {
  "azure-devops": { one: "tag", many: "tags" },
  jira: { one: "label", many: "labels" },
  github: { one: "label", many: "labels" },
};

/** "Tags" or "Labels" for items of these tools; "Tags" where both mix, or when none is known. */
export function labelsHeading(systems: readonly Source[]): string {
  return systems.length > 0 && systems.every((system) => LABELS_WORD[system].many === "labels") ? "Labels" : "Tags";
}

/** Azure DevOps: at most this many characters in one tag. */
const ADO_TAG_LENGTH = 400;
/** The most of them a tool takes on one item, where it has a limit. */
const MOST_ON_ONE_ITEM: Record<Source, number | undefined> = { "azure-devops": 100, jira: undefined, github: undefined };

/** Why the tool won't take this tag, in plain words; null when it will. */
export function labelProblem(system: Source, label: string): string | null {
  const word = LABELS_WORD[system].one;
  if (label.trim() === "") return `A ${word} can't be empty.`;
  if (label !== label.trim()) return `"${label}" starts or ends with a space. Take the space out.`;
  switch (system) {
    case "azure-devops":
      if (/[,;]/.test(label)) return `"${label}" can't be a tag: Azure DevOps doesn't allow , or ; in a tag. Split it in two, or use - instead.`;
      if (label.length > ADO_TAG_LENGTH) return `A tag can be at most ${ADO_TAG_LENGTH} characters long; "${label.slice(0, 30)}…" has ${label.length}.`;
      return null;
    case "jira":
      return /\s/.test(label) ? `"${label}" can't be a label: Jira labels can't contain spaces. Try "${label.replace(/\s+/g, "-")}".` : null;
    case "github":
      // A label may hold spaces. What else GitHub refuses, it says when the label is written.
      return null;
  }
}

/** Something the tool takes but that may surprise, such as a tag its queries can't find; null when there's nothing to say. */
export function labelWarning(system: Source, label: string): string | null {
  switch (system) {
    case "azure-devops":
      return label.startsWith("@") ? `Azure DevOps queries can't find a tag that starts with @.` : null;
    case "jira":
    case "github":
      return null;
  }
}

/** Why the tool won't take this list of tags on one item; empty when it will. Each problem once. */
export function labelsProblems(system: Source, labels: readonly string[]): string[] {
  const problems = labels.flatMap((label) => labelProblem(system, label) ?? []);
  const most = MOST_ON_ONE_ITEM[system];
  if (most !== undefined && labels.length > most) {
    problems.push(`${SOURCE_LABELS[system]} takes at most ${most} ${LABELS_WORD[system].many} on one item; this has ${labels.length}.`);
  }
  const seen = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) problems.push(`"${label}" is in the list twice.`);
    seen.add(label);
  }
  return [...new Set(problems)];
}

/**
 * A tag as people mean it: without case, spaces, dashes, underscores or dots, so "tech-debt",
 * "Tech Debt" and "tech_debt" are the same. For finding a tag in use, never for writing one.
 */
export const tagMeaning = (tag: string) => tag.toLowerCase().replace(/[\s\-_.]+/g, "");

/** Whether `text` finds `tag`: inside it, the way people mean them (tagMeaning). */
export const tagFinds = (tag: string, text: string) => tagMeaning(tag).includes(tagMeaning(text));

/** The tags a draft adds and removes, against the item as it was when the draft was made. */
export function labelChanges(base: readonly string[], wanted: readonly string[]): { added: string[]; removed: string[] } {
  return { added: wanted.filter((label) => !base.includes(label)), removed: base.filter((label) => !wanted.includes(label)) };
}

/**
 * What an item's tags become when a draft is applied: the item's tags now, with the ones the draft
 * added and without the ones it removed, so a tag someone added in the tool since stays. Without
 * the item as it was when drafted (`base`), the draft's list as it is.
 */
export function mergedLabels(current: readonly string[], base: readonly string[] | undefined, wanted: readonly string[]): string[] {
  if (!base) return [...wanted];
  const { added, removed } = labelChanges(base, wanted);
  return [...current.filter((label) => !removed.includes(label)), ...added.filter((label) => !current.includes(label))];
}

/** Whether the item already has what a draft does to its tags: every added one there, every removed one gone. */
export function labelsDone(current: readonly string[], base: readonly string[] | undefined, wanted: readonly string[]): boolean {
  if (!base) return current.length === wanted.length && wanted.every((label) => current.includes(label));
  const { added, removed } = labelChanges(base, wanted);
  return added.every((label) => current.includes(label)) && removed.every((label) => !current.includes(label));
}

/** A tag's color as Azure DevOps shows it: a CSS color for the chip, and one for its text. */
const tagColorSchema = z.object({ background: z.string(), text: z.string().optional() });
export type TagColor = z.infer<typeof tagColorSchema>;

/** A tag in use (GET /api/tags): on how many items, open ones (to do or in progress) among them, and its color. */
const tagInUseSchema = z.object({
  name: z.string(),
  source: sourceSchema,
  project: z.string(),
  items: z.number().int(),
  openItems: z.number().int(),
  color: tagColorSchema.optional(),
});
export type TagInUse = z.infer<typeof tagInUseSchema>;
export const tagsInUseSchema = z.object({ tags: z.array(tagInUseSchema) });
export type TagsInUse = z.infer<typeof tagsInUseSchema>;

/** Only colors a browser can draw as they are: #rgb or #rrggbb, as Azure DevOps stores them. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** How light a #rgb or #rrggbb color is, 0 (black) to 1 (white): WCAG 2's relative luminance. Undefined for anything else. */
function luminance(color: string): number | undefined {
  if (!HEX_COLOR.test(color)) return undefined;
  const hex = color.length === 4 ? [...color.slice(1)].map((digit) => digit + digit).join("") : color.slice(1);
  const [red, green, blue] = [0, 2, 4].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

/** How well one color reads on another, 1 (the same) to 21 (black on white): WCAG 2's contrast ratio. */
export function contrastOf(a: string, b: string): number | undefined {
  const [first, second] = [luminance(a), luminance(b)];
  if (first === undefined || second === undefined) return undefined;
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** What small text needs to be read on its background (WCAG 2, level AA). */
export const READABLE_CONTRAST = 4.5;

/** A #rgb or #rrggbb color as hue (0 to 360), saturation and lightness (0 to 1). */
function hslOf(color: string): { h: number; s: number; l: number } | undefined {
  if (!HEX_COLOR.test(color)) return undefined;
  const hex = color.length === 4 ? [...color.slice(1)].map((digit) => digit + digit).join("") : color.slice(1);
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const spread = max - min;
  const s = spread / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return { h: h * 60, s, l };
}

function hexOf(h: number, s: number, l: number): string {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const channel = (offset: number) => {
    const k = (offset + h / 30) % 12;
    const value = l - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** A chip's colors: its fill, its text and its edge. */
export interface ChipColors {
  background: string;
  text: string;
  border: string;
}

/**
 * A tag's chip from its board color, made light (asked for 2026-11-24): a pale fill in the color's
 * hue with darker text of the same hue, and on a dark page a deep fill with light text. The board's
 * own fill was too heavy for a chip, and its dark colors left the text unreadable. A darker board
 * color stays a little deeper, so navy and sky blue still differ. The text always reaches
 * READABLE_CONTRAST on its fill. Undefined for a color that isn't #rgb or #rrggbb.
 */
export function tagChipColors(color: string): { light: ChipColors; dark: ChipColors } | undefined {
  const from = hslOf(color);
  if (!from) return undefined;
  const { h, s, l } = from;
  // The text moves away from the fill, a step at a time, until it can be read on it.
  const readable = (background: string, saturation: number, start: number, step: number) => {
    let lightness = start;
    let text = hexOf(h, saturation, lightness);
    while ((contrastOf(text, background) ?? READABLE_CONTRAST) < READABLE_CONTRAST && lightness > 0 && lightness < 1) {
      lightness = Math.max(0, Math.min(1, lightness + step));
      text = hexOf(h, saturation, lightness);
    }
    return text;
  };
  const lightFill = hexOf(h, Math.min(s, 0.85), 0.89 + 0.06 * l);
  const darkFill = hexOf(h, Math.min(s, 0.5), 0.17 + 0.06 * l);
  return {
    light: { background: lightFill, text: readable(lightFill, Math.min(s, 0.9), 0.3, -0.02), border: hexOf(h, Math.min(s, 0.7), 0.74 + 0.08 * l) },
    dark: { background: darkFill, text: readable(darkFill, Math.min(s, 0.85), 0.8, 0.02), border: hexOf(h, Math.min(s, 0.5), 0.3 + 0.08 * l) },
  };
}

/** The key a tag's color is found by. Azure DevOps matches a tag color to tags whatever their case. */
export const tagColorKey = (source: Source, project: string, tag: string) => `${source}\n${project}\n${tag.toLowerCase()}`;

/**
 * Each tag's color across the boards (PLAN.md M17): the one most boards give it, a tie going to the
 * first board by name. Keyed by tagColorKey. Boards without tag colors, and Jira's, give none.
 */
export function tagColorsOf(boards: readonly BoardSnapshot[]): Map<string, TagColor> {
  const votes = new Map<string, Map<string, { color: TagColor; count: number; first: number }>>();
  const byName = [...boards].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  byName.forEach((board, order) => {
    if (!("tagColors" in board.config)) return;
    for (const { tag, background, text } of board.config.tagColors ?? []) {
      if (!HEX_COLOR.test(background) || (text !== undefined && !HEX_COLOR.test(text))) continue;
      const key = tagColorKey(board.source, board.config.project, tag);
      const color: TagColor = { background, ...(text ? { text } : {}) };
      const id = `${background.toLowerCase()} ${text?.toLowerCase() ?? ""}`;
      const counts = votes.get(key) ?? new Map();
      const seen = counts.get(id);
      counts.set(id, seen ? { ...seen, count: seen.count + 1 } : { color, count: 1, first: order });
      votes.set(key, counts);
    }
  });
  const colors = new Map<string, TagColor>();
  for (const [key, counts] of votes) {
    const best = [...counts.values()].sort((a, b) => b.count - a.count || a.first - b.first)[0];
    if (best) colors.set(key, best.color);
  }
  return colors;
}
