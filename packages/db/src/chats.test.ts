import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteAllChats, deleteChat, listChats, readChat, saveChat } from "./chats";
import type { Db } from "./client";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const question = (text: string) => ({ id: `m-${text}`, role: "user" as const, parts: [{ type: "text", content: text }], metadata: { screen: { page: "board" } } });

describe("conversations", () => {
  it("are saved whole, replaced on the next save and listed newest first", async () => {
    await saveChat(db, "one", { title: "First", messages: [question("a")] }, new Date("2026-11-09T10:00:00Z"));
    await saveChat(db, "two", { title: "Second", messages: [question("b")] }, new Date("2026-11-09T11:00:00Z"));
    const saved = await saveChat(db, "one", { title: "First", messages: [question("a"), question("c")] }, new Date("2026-11-09T12:00:00Z"));
    expect(saved).toEqual({ id: "one", title: "First", createdAt: "2026-11-09T10:00:00.000Z", updatedAt: "2026-11-09T12:00:00.000Z" });

    expect((await listChats(db)).map((chat) => chat.id)).toEqual(["one", "two"]);
    expect(await listChats(db, 1)).toHaveLength(1);
    expect((await readChat(db, "one"))?.messages).toEqual([question("a"), question("c")]);
  });

  it("are gone once deleted", async () => {
    await saveChat(db, "one", { title: "First", messages: [question("a")] }, new Date());
    expect(await deleteChat(db, "one")).toBe(true);
    expect(await deleteChat(db, "one")).toBe(false);
    expect(await readChat(db, "one")).toBeNull();
  });

  it("are all gone at once, more than the list shows", async () => {
    for (let index = 0; index < 3; index++) await saveChat(db, `chat-${index}`, { title: `Chat ${index}`, messages: [question(`${index}`)] }, new Date());
    expect(await listChats(db, 2)).toHaveLength(2);
    expect(await deleteAllChats(db)).toBe(3);
    expect(await listChats(db)).toEqual([]);
    expect(await deleteAllChats(db)).toBe(0);
  });
});
