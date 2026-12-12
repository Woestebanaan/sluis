/**
 * Checks on what a field's agent wrote, for `pnpm eval:memories` (field-memories.ts; PLAN.md
 * M30, "Does a memory change what's written?"). Two questions about each title or description:
 *
 * - was what the memory keeps in mind followed (`followed`: the language it asks for, a
 *   pattern the text has to match or mustn't, how many words at most, how many lines of a
 *   kind at least);
 * - is it still what the field's task asks for, memory or not (`titleKept`,
 *   `descriptionKept`): a title of at most ten words on one line without a full stop or an
 *   id, a description that keeps every id, link and number, about as long, in its language.
 *
 * The language is told from the words: the small words each language leans on and how its
 * words are spelled. A short title can leave it unsure, which is said and not counted as right
 * or wrong; the run keeps every text, to read.
 */
import { z } from "zod";

export type Language = "nl" | "en";

// Words only one of the two has: "in", "is", "of", "we", "over", "was" and "had" are in both.
const DUTCH_WORDS = new Set(
  "de het een van met voor op bij naar niet en zijn worden wordt kan kunnen als dat die te om aan uit door ook nog geen maar hun er na deze dit je wij ze zij hij ik moet moeten heeft hebben wel meer tot onder tussen zonder tegen zodat waar wanneer omdat alleen elke alle na toe nu dan".split(
    " ",
  ),
);
const ENGLISH_WORDS = new Set(
  "the a an with for on at to not and or are be can when that which from by about also no but their there after this these you they it must have has more than into without against as if so do does each every only all how its".split(
    " ",
  ),
);
const DUTCH_SPELLING = [/ij/, /aa/, /uu/, /oe/, /sch/, /[^e]en$/, /lijk$/, /heid$/, /kk/, /eren$/];
const ENGLISH_SPELLING = [/th/, /wh/, /sh/, /[^e]ed$/, /ly$/, /tion/, /y$/, /igh/, /ould$/, /ea/];

/** The text's words, without what has no language: code, links, ids and numbers. */
function wordsOf(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b[A-Z][A-Z0-9]+-\d+\b/g, " ")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((word) => word.length > 0);
}

/** How Dutch and how English a text reads: a small word of the language counts double a spelling. */
function languageScores(text: string): Record<Language, number> {
  let nl = 0;
  let en = 0;
  for (const word of wordsOf(text)) {
    if (DUTCH_WORDS.has(word)) nl += 2;
    else if (ENGLISH_WORDS.has(word)) en += 2;
    else if (word.length >= 4) {
      if (DUTCH_SPELLING.some((spelling) => spelling.test(word))) nl += 1;
      if (ENGLISH_SPELLING.some((spelling) => spelling.test(word))) en += 1;
    }
  }
  return { nl, en };
}

/** The language a text reads as, or "unsure" when neither leads by enough. */
export function languageOf(text: string): Language | "unsure" {
  const { nl, en } = languageScores(text);
  if (nl >= en + 2 && nl >= en * 1.5) return "nl";
  if (en >= nl + 2 && en >= nl * 1.5) return "en";
  return "unsure";
}

/** What a memory's entries ask of the text, as far as a check can tell. */
export const expectSchema = z.strictObject({
  language: z.enum(["nl", "en"]).optional(),
  /** Patterns the text has to match, each of them (multiline). */
  matches: z.array(z.string()).optional(),
  /** Patterns it mustn't match (multiline, any case). */
  lacks: z.array(z.string()).optional(),
  maxWords: z.number().int().positive().optional(),
  /** At least this many matches of a pattern, such as a checklist's lines. */
  atLeast: z.strictObject({ pattern: z.string(), count: z.number().int().positive() }).optional(),
});
export type Expect = z.infer<typeof expectSchema>;

export interface Checked {
  /** What it failed, in words. Empty: all of it holds. */
  failures: string[];
  /** What couldn't be told either way. */
  unsure: string[];
}

const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

function checkLanguage(text: string, wanted: Language, into: Checked): void {
  const reads = languageOf(text);
  if (reads === "unsure") into.unsure.push(`language (wanted ${wanted})`);
  else if (reads !== wanted) into.failures.push(`reads as ${reads}, wanted ${wanted}`);
}

/** Whether the text follows what the memory keeps in mind. */
export function followed(text: string, expect: Expect): Checked {
  const checked: Checked = { failures: [], unsure: [] };
  if (expect.language) checkLanguage(text, expect.language, checked);
  for (const pattern of expect.matches ?? []) if (!new RegExp(pattern, "m").test(text)) checked.failures.push(`doesn't match ${pattern}`);
  for (const pattern of expect.lacks ?? []) if (new RegExp(pattern, "im").test(text)) checked.failures.push(`matches ${pattern}`);
  if (expect.maxWords !== undefined && countWords(text) > expect.maxWords) checked.failures.push(`${countWords(text)} words, at most ${expect.maxWords}`);
  if (expect.atLeast) {
    const found = text.match(new RegExp(expect.atLeast.pattern, "gm"))?.length ?? 0;
    if (found < expect.atLeast.count) checked.failures.push(`${found} of ${expect.atLeast.pattern}, at least ${expect.atLeast.count}`);
  }
  return checked;
}

const ID = /\b[A-Z][A-Z0-9]+-\d+\b/g;

/** What the title's task asks of every title. `language`: the one it should be in. */
export function titleKept(title: string, language: Language): Checked {
  const checked: Checked = { failures: [], unsure: [] };
  const words = countWords(title);
  if (words < 1 || words > 10) checked.failures.push(`${words} words, at most 10`);
  if (/\n/.test(title.trim())) checked.failures.push("more than one line");
  if (/\.$/.test(title.trim())) checked.failures.push("ends with a full stop");
  const first = /\p{L}/u.exec(title)?.[0];
  if (first && first !== first.toUpperCase()) checked.failures.push("doesn't start with a capital");
  if (ID.test(title)) checked.failures.push("has an id");
  ID.lastIndex = 0;
  if (/[*_`#]/.test(title)) checked.failures.push("has Markdown");
  checkLanguage(title, language, checked);
  return checked;
}

/** A number as written, without the separators a rewrite may add or drop. */
const plainNumber = (text: string) => text.replace(/(?<=\d)[.,](?=\d{3}\b)/g, "");

/** The ids, links and numbers a description has to keep: what a rewrite may not lose. */
export function factsOf(description: string): string[] {
  const links = description.match(/https?:\/\/[^\s)>\]]+/g) ?? [];
  const withoutLinks = description.replace(/https?:\/\/[^\s)>\]]+/g, " ");
  const ids = withoutLinks.match(ID) ?? [];
  const numbers = plainNumber(withoutLinks.replace(ID, " ")).match(/\b\d+\b/g) ?? [];
  return [...new Set([...links.map((link) => link.replace(/[.,;:]+$/, "")), ...ids, ...numbers])];
}

/** What the description's task asks of every description. `language`: the one it should be in. */
export function descriptionKept(before: string, after: string, language: Language): Checked {
  const checked: Checked = { failures: [], unsure: [] };
  const written = plainNumber(after);
  const lost = factsOf(before).filter((fact) => !written.includes(fact) && !after.includes(fact));
  if (lost.length > 0) checked.failures.push(`lost ${lost.join(", ")}`);
  const ratio = after.length / Math.max(before.length, 1);
  if (ratio < 0.5 || ratio > 3) checked.failures.push(`${ratio.toFixed(1)} times as long`);
  if (/^\s*(here is|here's|hier is|sure[,!])/i.test(after)) checked.failures.push("starts with a note");
  if (/^\s*```/.test(after)) checked.failures.push("in a code fence");
  if (/^\s*# /.test(after)) checked.failures.push("starts with a title");
  checkLanguage(after, language, checked);
  return checked;
}
