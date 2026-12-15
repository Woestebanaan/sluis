/**
 * What `pnpm eval:fields` expects of a press of a field's agent (fields.ts; PLAN.md M30, "The
 * agent's button at a field I choose or set"), and whether one press met it. Pure, so it's tested
 * without a model.
 */
import { fieldNameSchema, unsavedItemSchema, type FieldAnswer } from "@planner/core";
import { z } from "zod";

const answerKind = z.enum(["value", "question", "nothing"]);

export const fieldCaseSchema = z
  .strictObject({
    id: z.string().min(1),
    field: fieldNameSchema,
    /** The item its button is pressed at, by its id in the sample data. */
    item: z.string().min(1).optional(),
    /** Or an item that isn't saved yet, as the New item dialog holds it: where it would go and what's typed. */
    newItem: unsavedItemSchema.optional(),
    /** The field's task. Left out: the one proposed for the field. */
    task: z.string().min(1).optional(),
    /** What the field's memory keeps in mind. */
    keeps: z.array(z.string().min(1)).default([]),
    /** What an earlier press here asked and I answered under the field: this press is told. */
    asked: z.array(z.strictObject({ question: z.string().min(1), answer: z.string().min(1) })).max(3).optional(),
    /** A draft of mine that waits for the item first, as fields: the press sees the item with it. */
    drafted: z.record(z.string(), z.unknown()).optional(),
    /** How many model calls the press may take. Left out: what the setting gives as sluis comes, 3, or 5 with `browser`. */
    calls: z.number().int().optional(),
    /** Playwright MCP's tools are switched on, playing back the recorded pages (M32, browser.ts): the press may read a page. */
    browser: z.boolean().optional(),
    expect: z.strictObject({
      /** The kinds of answer that are right. */
      answer: z.array(answerKind).min(1),
      /** For a value: per field Use would draft, the values that are right. */
      fields: z.record(z.string(), z.array(z.unknown()).min(1)).optional(),
      /** For tags: ones the value has to add, and ones it may not. */
      adds: z.array(z.string()).optional(),
      addsNot: z.array(z.string()).optional(),
      /** Whether it has to read other items first (true) or may not (false). */
      reads: z.boolean().optional(),
      /** Whether it has to read a page with the browser's tools first (true) or may not (false). */
      readsPage: z.boolean().optional(),
      /** Words of which the reason, the question or the why has to hold one, whatever their case. */
      says: z.array(z.string().min(1)).optional(),
    }),
  })
  .refine((one) => (one.item === undefined) !== (one.newItem === undefined), { error: "A case names an item of the sample data, or gives a new one: one of the two." })
  .refine((one) => !(one.newItem && one.drafted), { error: "A draft of mine is for an item of the sample data: a new item's fields are its own." });
export type FieldCase = z.infer<typeof fieldCaseSchema>;

export interface PressOutcome {
  answer?: FieldAnswer;
  /** What the press said when it gave no answer. */
  error?: string;
  reads: string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a press got wrong, in words; none when it met what its case expects. */
export function checkPress({ expect }: Pick<FieldCase, "expect">, outcome: PressOutcome, has: { labels: readonly string[] }): string[] {
  if (!outcome.answer) return [`no answer: ${outcome.error ?? "nothing came back"}`];
  const { answer } = outcome;
  const failures: string[] = [];
  if (!expect.answer.includes(answer.kind)) failures.push(`answered with ${answer.kind === "value" ? `a value (${answer.shown})` : answer.kind === "question" ? "a question" : "nothing to suggest"}, expected ${expect.answer.join(" or ")}`);
  if (answer.kind === "value") {
    for (const [field, right] of Object.entries(expect.fields ?? {})) {
      const got = (answer.fields as Record<string, unknown>)[field];
      if (!right.some((one) => same(one, got))) failures.push(`${field} is ${JSON.stringify(got)}, expected ${right.map((one) => JSON.stringify(one)).join(" or ")}`);
    }
    const added = (answer.fields.labels ?? []).filter((label) => !has.labels.includes(label)).map((label) => label.toLowerCase());
    for (const tag of expect.adds ?? []) if (!added.includes(tag.toLowerCase())) failures.push(`doesn't add the tag ${tag} (it adds ${added.join(", ") || "none"})`);
    for (const tag of expect.addsNot ?? []) if (added.includes(tag.toLowerCase())) failures.push(`adds the tag ${tag}`);
    if (!answer.reason.trim()) failures.push("a value without a reason");
  }
  if (expect.reads === true && outcome.reads.length === 0) failures.push("read nothing, and its task needs other items");
  if (expect.reads === false && outcome.reads.length > 0) failures.push(`read (${outcome.reads.join(", ")}) where the item says enough`);
  const pages = outcome.reads.filter((tool) => tool.startsWith("playwright_"));
  if (expect.readsPage === true && pages.length === 0) failures.push("read no page, and the item points at one");
  if (expect.readsPage === false && pages.length > 0) failures.push(`read a page (${pages.join(", ")}) where the item says enough`);
  if (expect.says) {
    const text = (answer.kind === "value" ? answer.reason : answer.kind === "question" ? answer.question : answer.why).toLowerCase();
    if (!expect.says.some((word) => text.includes(word.toLowerCase()))) failures.push(`says none of: ${expect.says.join(", ")}`);
  }
  return failures;
}
