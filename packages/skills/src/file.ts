/**
 * The text of a SKILL.md (PLAN.md M29; https://agentskills.io/specification): the part at the
 * top between two lines of ---, which is YAML and holds the name and the description, and the
 * instructions under it. Read leniently, as the format's guide asks of a client: many such files
 * have a description with a colon in it and no quotes, which YAML refuses, so that line is tried
 * once more as plain text. A change keeps every other line of that part as it is.
 */
import { SKILL_LIMITS, type SkillText } from "@planner/core";
import { parse, parseDocument, stringify } from "yaml";

export interface SkillFile extends SkillText {
  /** The name it gives itself, when it does. */
  name?: string;
  /** The part at the top, as YAML that reads. */
  top: string;
}

const SHAPE = /^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;

/** The YAML as something that reads, or nothing: as it is, or else with the plain values of its first-level lines quoted. */
function readable(top: string): { top: string; values: Record<string, unknown> } | undefined {
  const asObject = (text: string) => {
    try {
      const values: unknown = parse(text);
      return typeof values === "object" && values !== null && !Array.isArray(values) ? { top: text, values: values as Record<string, unknown> } : undefined;
    } catch {
      return undefined;
    }
  };
  const quoted = () =>
    top
      .split(/\r?\n/)
      .map((line) => line.replace(/^([A-Za-z][\w-]*):[ \t]+([^"'[{>|&*!#].*)$/, (_line, key: string, value: string) => `${key}: ${JSON.stringify(value.trim())}`))
      .join("\n");
  return asObject(top) ?? asObject(quoted());
}

/** What a SKILL.md says, or why it can't be read, in words. */
export function readSkillFile(text: string): SkillFile | { problem: string } {
  const [, top, body] = SHAPE.exec(text) ?? [];
  if (top === undefined) return { problem: "Its SKILL.md doesn't start with a part between two lines of ---, where its name and description are." };
  const read = readable(top);
  if (!read) return { problem: "The part at the top of its SKILL.md can't be read: it isn't YAML." };
  const { name, description } = read.values;
  if (typeof description !== "string" || !description.trim()) return { problem: "Its SKILL.md has no description, which says when to use it." };
  if (description.trim().length > SKILL_LIMITS.description) return { problem: `Its description is ${description.trim().length.toLocaleString("en-US")} characters, and at most ${SKILL_LIMITS.description.toLocaleString("en-US")} fit.` };
  if (!body?.trim()) return { problem: "Its SKILL.md has no instructions under the part at the top." };
  return { ...(typeof name === "string" ? { name } : {}), description: description.trim(), body: body.trim(), top: read.top };
}

/** A SKILL.md's text: a new one, or with `before` that file with its description and instructions as given and the rest of its top kept. */
export function writeSkillFile(name: string, { description, body }: SkillText, before?: SkillFile): string {
  let top: string;
  if (before) {
    const document = parseDocument(before.top);
    if (before.description !== description) document.set("description", description);
    top = document.toString({ lineWidth: 0 });
  } else {
    top = stringify({ name, description }, { lineWidth: 0 });
  }
  return `---\n${top.trimEnd()}\n---\n\n${body.trim()}\n`;
}
