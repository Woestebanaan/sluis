import { describe, expect, it } from "vitest";
import { RESET_PART_WORDS, RESET_PARTS, resetRequestSchema, UNKNOWN_RESET_PART } from "./reset";

describe("resetRequestSchema", () => {
  it("takes a factory reset, or chosen parts, each once and in the page's order", () => {
    expect(resetRequestSchema.parse({ kind: "factory" })).toEqual({ kind: "factory" });
    expect(resetRequestSchema.parse({ kind: "parts", parts: ["chats"] })).toEqual({ kind: "parts", parts: ["chats"] });
    expect(resetRequestSchema.parse({ kind: "parts", parts: ["settings", "chats", "settings"] })).toEqual({ kind: "parts", parts: ["chats", "settings"] });
  });

  it("refuses nothing chosen, and a part it doesn't know", () => {
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: [] }).error?.issues[0]?.message).toBe("Pick at least one thing to reset.");
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: ["everything"] }).success).toBe(false);
    // The parts of before M37, which took settings' lines along: their lines are settings.jsonc's now.
    for (const before of ["connections", "ai", "keys"]) expect(resetRequestSchema.safeParse({ kind: "parts", parts: [before] }).error?.issues[0]?.message).toBe(UNKNOWN_RESET_PART);
  });
});

describe("the parts", () => {
  it("lists the database's first, then the files in the data folder", () => {
    const places = RESET_PARTS.map((part) => RESET_PART_WORDS[part].place);
    expect(places).toEqual([...places].sort((a, b) => (a === b ? 0 : a === "database" ? -1 : 1)));
    expect(RESET_PARTS.filter((part) => RESET_PART_WORDS[part].place === "files")).toEqual(["settings", "variables", "memories", "skills"]);
  });
});
