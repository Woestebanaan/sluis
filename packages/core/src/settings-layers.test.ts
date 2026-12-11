import { describe, expect, it } from "vitest";
import { z } from "zod";
import { secretReference, secretReferenceSchema } from "./secrets";
import { changedSettings, checkSetting, effectsOf, looksSecret, resolveSettings, sameValue, secretsUsed } from "./settings-layers";
import type { SettingList } from "./settings-list";

/** A small list of its own, so the layers are tried apart from what sluis has today. */
const LIST = {
  "paint.color": { section: "planning", title: "Color", description: "The color.", schema: z.enum(["red", "blue"]).default("red"), follows: "ai" },
  "paint.width": {
    section: "planning",
    title: "Width",
    description: "How wide.",
    schema: z.number({ error: "A width is a number." }).int().min(1, { error: "A width is at least 1." }).optional(),
    follows: "schedules",
    was: ["paint.size", "brush.size"],
  },
  "paint.names": {
    section: "planning",
    title: "Names",
    description: "Who paints.",
    schema: z
      .array(z.string().trim().min(1, { error: "A name can't be empty." }))
      .transform((names) => [...new Set(names)])
      .default([]),
    follows: "ai",
  },
  "paint.note": { section: "planning", title: "Note", description: "A note, or null for none.", schema: z.string().nullable().optional() },
  "paint.shopToken": { section: "planning", title: "Shop token", description: "The secret the shop is asked with.", schema: secretReferenceSchema.default(secretReference("shop")), secret: "read" },
  "paint.orderToken": { section: "planning", title: "Order token", description: "The secret paint is ordered with.", schema: secretReferenceSchema.optional(), secret: "write" },
} satisfies SettingList;

const NO_PAINT = { "paint.color": "red", "paint.width": undefined, "paint.names": [], "paint.note": undefined, "paint.shopToken": "${secret:shop}", "paint.orderToken": undefined };

describe("the layers of a setting", () => {
  it("gives the default when nothing sets it, and nothing for a setting without one", () => {
    const { values, from, problems } = resolveSettings(LIST, {});
    expect(values).toEqual(NO_PAINT);
    expect(new Set(Object.values(from))).toEqual(new Set(["default"]));
    expect(problems).toEqual([]);
  });

  it("puts what sluis found above the default, and the file above both", () => {
    const { values, from } = resolveSettings(LIST, { found: { "paint.color": "blue", "paint.width": 3 }, file: { "paint.width": 5 } });
    expect(values).toMatchObject({ "paint.color": "blue", "paint.width": 5 });
    expect(from).toMatchObject({ "paint.color": "found", "paint.width": "file", "paint.names": "default" });
  });

  it("tidies a value the way its check does", () => {
    expect(resolveSettings(LIST, { file: { "paint.names": [" Ann ", "Bo", "Ann"] } }).values["paint.names"]).toEqual(["Ann", "Bo"]);
  });

  it("takes null as a value where a setting allows it", () => {
    const { values, from } = resolveSettings(LIST, { found: { "paint.note": "wet" }, file: { "paint.note": null } });
    expect(values["paint.note"]).toBeNull();
    expect(from["paint.note"]).toBe("file");
  });

  it("leaves a value that doesn't pass out of use, and says what counts instead", () => {
    const byDefault = resolveSettings(LIST, { file: { "paint.color": "green", "paint.width": 0 } });
    expect(byDefault.values).toMatchObject({ "paint.color": "red", "paint.width": undefined });
    expect(byDefault.problems).toEqual([
      { kind: "invalid", id: "paint.color", message: expect.stringMatching(/^paint\.color: .+ Until that's fixed, the default counts\.$/) },
      { kind: "invalid", id: "paint.width", message: "paint.width: A width is at least 1. Until that's fixed, it counts as not set." },
    ]);

    const byFound = resolveSettings(LIST, { found: { "paint.width": 3 }, file: { "paint.width": "wide" } });
    expect(byFound.values["paint.width"]).toBe(3);
    expect(byFound.problems[0]?.message).toBe("paint.width: A width is a number. Until that's fixed, what sluis found in the tool counts.");
  });

  it("says where in a list or an object the trouble is", () => {
    expect(resolveSettings(LIST, { file: { "paint.names": ["Ann", " "] } }).problems[0]?.message).toMatch(/^paint\.names: At 1: A name can't be empty\./);
  });

  it("never repeats a value in what it says: it may be a token in the wrong place", () => {
    const { problems } = resolveSettings(LIST, { file: { "paint.color": "sk-not-for-anyones-eyes", "paint.names": "sk-not-for-anyones-eyes", "brush.kind": "sk-not-for-anyones-eyes" } });
    expect(problems).toHaveLength(3);
    expect(JSON.stringify(problems)).not.toContain("sk-not-for-anyones-eyes");
  });

  it("skips what sluis found when it no longer passes, without a word", () => {
    const { values, from, problems } = resolveSettings(LIST, { found: { "paint.color": "green" } });
    expect([values["paint.color"], from["paint.color"], problems]).toEqual(["red", "default", []]);
  });

  it("says a line that's no setting does nothing, and leaves the file's own lines alone", () => {
    const { values, problems } = resolveSettings(LIST, { file: { $schema: "./settings.schema.json", "paint.colour": "blue" } });
    expect(values["paint.color"]).toBe("red");
    expect(problems).toEqual([{ kind: "unknown", id: "paint.colour", message: "paint.colour isn't a setting sluis knows, so it does nothing. Check its spelling, or take it out." }]);
  });

  it("refuses a line that looks like a token, and says where a token goes", () => {
    const { problems } = resolveSettings(LIST, { file: { "jira.readToken": "abc", "chat.key": "def", "ai.chat.apiKey": "ghi" } });
    expect(problems.map((problem) => [problem.kind, problem.id])).toEqual([
      ["secret", "jira.readToken"],
      ["secret", "chat.key"],
      ["secret", "ai.chat.apiKey"],
    ]);
    expect(problems[0]?.message).toBe(
      "jira.readToken looks like a token or a key. Those are never read from settings.json: take it out of the file, and save it in Settings, under Secrets, where it's kept encrypted. A setting that needs one names it there, as ${secret:name}.",
    );
    expect(JSON.stringify(problems)).not.toMatch(/abc|def|ghi/);
    for (const id of ["paint.color", "mapping.jira.kinds", "sync.full.at"]) expect(looksSecret(id), id).toBe(false);
  });

  it("takes a secret's name where a setting needs a secret, and never the token itself", () => {
    const named = resolveSettings(LIST, { file: { "paint.shopToken": "${secret:my-shop}", "paint.orderToken": "${secret:orders}" } });
    expect(named.problems).toEqual([]);
    expect(secretsUsed(LIST, named.values)).toEqual([
      { name: "my-shop", id: "paint.shopToken", title: "Shop token", use: "read" },
      { name: "orders", id: "paint.orderToken", title: "Order token", use: "write" },
    ]);

    const pasted = resolveSettings(LIST, { file: { "paint.shopToken": "sk-not-for-anyones-eyes", "paint.orderToken": "sk-not-for-anyones-eyes" } });
    expect(pasted.values).toMatchObject({ "paint.shopToken": "${secret:shop}", "paint.orderToken": undefined });
    expect(pasted.problems).toEqual([
      {
        kind: "secret",
        id: "paint.shopToken",
        message: "paint.shopToken: Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file. Until that's fixed, the default counts.",
      },
      { kind: "secret", id: "paint.orderToken", message: expect.stringMatching(/A token or a key itself is never written in this file\. Until that's fixed, it counts as not set\.$/) },
    ]);
    expect(JSON.stringify(pasted.problems)).not.toContain("sk-not-for-anyones-eyes");
    // Only the settings that take a secret say which one they use.
    expect(secretsUsed(LIST, resolveSettings(LIST, {}).values)).toEqual([{ name: "shop", id: "paint.shopToken", title: "Shop token", use: "read" }]);
  });

  it("still reads a setting by the name it had, and says its new one", () => {
    const { values, from, problems } = resolveSettings(LIST, { file: { "brush.size": 4 } });
    expect([values["paint.width"], from["paint.width"]]).toEqual([4, "file"]);
    expect(problems).toEqual([{ kind: "renamed", id: "brush.size", message: "brush.size is called paint.width now. It's still read; give it its new name when you're there." }]);
  });

  it("goes by the new name when both are there", () => {
    const { values, problems } = resolveSettings(LIST, { file: { "paint.size": 4, "paint.width": 6 } });
    expect(values["paint.width"]).toBe(6);
    expect(problems).toEqual([{ kind: "renamed", id: "paint.size", message: "paint.size is called paint.width now, which is in the file too and counts. Take paint.size out." }]);
  });

  it("isn't fooled by a line named like something every object has", () => {
    const file = Object.assign(Object.create(null) as Record<string, unknown>, { constructor: 1, toString: 2 });
    const { values, problems } = resolveSettings(LIST, { file });
    expect(values["paint.color"]).toBe("red");
    expect(problems.map((problem) => problem.kind)).toEqual(["unknown", "unknown"]);
    expect(checkSetting(LIST, "constructor", 1)).toEqual({ problem: "There's no setting constructor." });
  });
});

describe("a value for one setting", () => {
  it("comes back checked and tidied", () => {
    expect(checkSetting(LIST, "paint.names", ["Ann ", "Ann"])).toEqual({ value: ["Ann"] });
    expect(checkSetting(LIST, "paint.width", undefined)).toEqual({ value: undefined });
  });

  it("or with what's wrong with it", () => {
    expect(checkSetting(LIST, "paint.width", 0)).toEqual({ problem: "paint.width: A width is at least 1." });
    expect(checkSetting(LIST, "paint.depth", 1)).toEqual({ problem: "There's no setting paint.depth." });
  });
});

describe("two values", () => {
  it("are the same when they'd be written the same, whatever the order of an object's lines", () => {
    expect(sameValue({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameValue([], [])).toBe(true);
  });

  it("differ by a list's order, a missing line, or a list against an object", () => {
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameValue({ a: 1 }, { b: 1 })).toBe(false);
    expect(sameValue([], {})).toBe(false);
    expect(sameValue(null, {})).toBe(false);
    expect(sameValue("1", 1)).toBe(false);
  });
});

describe("a change of the settings", () => {
  const before = resolveSettings(LIST, { file: { "paint.width": 2, "paint.names": ["Ann"] } }).values;
  const after = resolveSettings(LIST, { file: { "paint.width": 3, "paint.names": ["Ann"], "paint.color": "blue" } }).values;

  it("names the settings whose value differs, in the list's order", () => {
    expect(changedSettings(LIST, before, after)).toEqual(["paint.color", "paint.width"]);
    expect(changedSettings(LIST, before, before)).toEqual([]);
  });

  it("says what has to follow, each thing once", () => {
    expect(effectsOf(LIST, ["paint.color", "paint.width", "paint.names", "paint.note", "paint.gone"])).toEqual(["ai", "schedules"]);
  });
});
