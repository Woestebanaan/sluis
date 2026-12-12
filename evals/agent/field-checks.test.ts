import type { FieldAnswer } from "@planner/core";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import { checkPress, fieldCaseSchema, type FieldCase } from "./field-checks";

const value = (fields: Extract<FieldAnswer, { kind: "value" }>["fields"], shown: string, reason = "The description says so."): FieldAnswer => ({ kind: "value", fields, shown, reason });
const check = (expected: FieldCase["expect"], answer: FieldAnswer | undefined, more: { reads?: string[]; labels?: string[]; error?: string } = {}) =>
  checkPress({ expect: expected }, { ...(answer ? { answer } : {}), ...(more.error ? { error: more.error } : {}), reads: more.reads ?? [] }, { labels: more.labels ?? [] });

describe("what a press of a field's agent has to meet in the eval", () => {
  it("is the kind of answer its case expects", () => {
    expect(check({ answer: ["question", "nothing"] }, { kind: "question", question: "How urgent is it?" })).toEqual([]);
    expect(check({ answer: ["question", "nothing"] }, value({ priority: 3 }, "Medium"))).toEqual(["answered with a value (Medium), expected question or nothing"]);
    expect(check({ answer: ["value"] }, { kind: "nothing", why: "It fits." })).toEqual(["answered with nothing to suggest, expected value"]);
    expect(check({ answer: ["value"] }, undefined, { error: "The model took too long." })).toEqual(["no answer: The model took too long."]);
  });

  it("is one of the values that are right, for each field Use would draft", () => {
    expect(check({ answer: ["value"], fields: { priority: [1, 2] } }, value({ priority: 2 }, "High"))).toEqual([]);
    expect(check({ answer: ["value"], fields: { priority: [1, 2] } }, value({ priority: 4 }, "Low"))).toEqual(["priority is 4, expected 1 or 2"]);
    expect(check({ answer: ["value"], fields: { type: ["Bug"] } }, value({ type: "Bug", state: "New" }, "Bug"))).toEqual([]);
    // A question is right where the case takes one, whatever the value would have been.
    expect(check({ answer: ["value", "question"], fields: { priority: [1] } }, { kind: "question", question: "Is it live?" })).toEqual([]);
  });

  it("counts the tags a value adds, not the ones the item had", () => {
    const answer = value({ labels: ["cart", "Payments"] }, "Payments");
    expect(check({ answer: ["value"], adds: ["payments"], addsNot: ["tech debt"] }, answer, { labels: ["cart"] })).toEqual([]);
    expect(check({ answer: ["value"], adds: ["cart"] }, answer, { labels: ["cart"] })).toEqual(["doesn't add the tag cart (it adds payments)"]);
    expect(check({ answer: ["value"], addsNot: ["payments"] }, answer, { labels: ["cart"] })).toEqual(["adds the tag payments"]);
  });

  it("wants a value's reason, the reads its case names, and the words it has to say", () => {
    expect(check({ answer: ["value"] }, value({ priority: 1 }, "Critical", " "))).toEqual(["a value without a reason"]);
    expect(check({ answer: ["value"], reads: true }, value({ priority: 1 }, "Critical"))).toEqual(["read nothing, and its task needs other items"]);
    expect(check({ answer: ["value"], reads: false }, value({ priority: 1 }, "Critical"), { reads: ["get_work_item"] })).toEqual(["read (get_work_item) where the item says enough"]);
    expect(check({ answer: ["value"], says: ["klant", "omdat"] }, value({ priority: 1 }, "Critical", "Elke Klant betaalt te weinig."))).toEqual([]);
    expect(check({ answer: ["nothing"], says: ["klant"] }, { kind: "nothing", why: "Nothing points to one." })).toEqual(["says none of: klant"]);
  });
});

describe("fields.yaml", () => {
  const cases = z.array(fieldCaseSchema).parse(parse(readFileSync(new URL("./fields.yaml", import.meta.url), "utf8")));

  it("reads as cases, each with an id of its own", () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map((one) => one.id)).size).toBe(cases.length);
  });

  it("has every field I choose or set, a memory that's followed, and an answer with nothing to go on", () => {
    expect([...new Set(cases.map((one) => one.field))].sort()).toEqual(["assigneeId", "endDate", "labels", "parentId", "points", "priority", "sprintId", "startDate", "state", "type"]);
    expect(cases.filter((one) => one.keeps.length > 0).length).toBeGreaterThanOrEqual(3);
    expect(cases.filter((one) => !one.expect.answer.includes("value")).length).toBeGreaterThanOrEqual(3);
  });
});
