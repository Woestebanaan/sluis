import { describe, expect, it } from "vitest";
import { KEYS_TAKE_TOKENS, resetPartTakenBy, resetRequestSchema, withResetPart } from "./reset";

describe("withResetPart", () => {
  it("adds and removes a part, in the page's order", () => {
    expect(withResetPart(["chats"], "items", true)).toEqual(["items", "chats"]);
    expect(withResetPart(["items", "chats"], "items", false)).toEqual(["chats"]);
  });

  it("brings the connections and AI along with new keys, which couldn't open their tokens", () => {
    expect(withResetPart([], "keys", true)).toEqual(["connections", "ai", "keys"]);
    expect(resetPartTakenBy(["connections", "ai", "keys"], "ai")).toBe("keys");
    expect(resetPartTakenBy(["connections", "ai"], "ai")).toBeUndefined();
  });

  it("drops new keys when what they take along is turned off", () => {
    expect(withResetPart(["connections", "ai", "keys"], "ai", false)).toEqual(["connections"]);
    expect(withResetPart(["connections", "ai", "keys"], "keys", false)).toEqual(["connections", "ai"]);
  });
});

describe("resetRequestSchema", () => {
  it("takes a factory reset, or chosen parts", () => {
    expect(resetRequestSchema.parse({ kind: "factory" })).toEqual({ kind: "factory" });
    expect(resetRequestSchema.parse({ kind: "parts", parts: ["chats"] })).toEqual({ kind: "parts", parts: ["chats"] });
  });

  it("refuses nothing chosen, a part it doesn't know, and new keys without what they take along", () => {
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: [] }).error?.issues[0]?.message).toBe("Pick at least one thing to reset.");
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: ["everything"] }).success).toBe(false);
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: ["keys", "connections"] }).error?.issues[0]?.message).toBe(KEYS_TAKE_TOKENS);
    expect(resetRequestSchema.safeParse({ kind: "parts", parts: ["keys", "connections", "ai"] }).success).toBe(true);
  });
});
