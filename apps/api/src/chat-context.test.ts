/** The chat model's context, asked of a pretend llama.cpp, kept, and filled in as `sluis.chatContext`. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readModelContext, saveModelContext, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openSettingsStore, type SettingsStore } from "@planner/settings";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { followChatContext, type ChatContext } from "./chat-context";

const ADDRESS = "http://models.example.com/v1";
const machine = () => Promise.resolve({ address: "192.0.2.10", clusterAddress: "192.0.2.1", name: "planner", user: "sanne", home: "/Users/sanne", system: "macos" as const });

let db: Db;
let close: () => Promise<void>;
let folder: string;
let store: SettingsStore;
let following: ChatContext | undefined;
/** What each model's context is at the server. One that isn't here isn't loaded. */
let loaded: Record<string, number>;
let asked: URL[];
let time: number;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-chat-context-"));
  store = await openSettingsStore({ folder, watch: false, machine });
  await store.change({ set: { "ai.chat.address": ADDRESS, "ai.chat.model": "qwen" } });
  [loaded, asked, time] = [{}, [], Date.parse("2026-12-19T12:00:00Z")];
});
afterEach(async () => {
  following?.stop();
  following = undefined;
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

const send = (async (url: URL) => {
  asked.push(url);
  const context = loaded[url.searchParams.get("model") ?? ""];
  return context ? Response.json({ default_generation_settings: { n_ctx: context } }) : Response.json({ error: { message: "model is not loaded" } }, { status: 400 });
}) as unknown as typeof fetch;
const follow = async () => (following = await followChatContext({ db, keys: {}, store, send, now: () => new Date(time) }));
const context = () => store.state().variables.system["sluis.chatContext"];

describe("the chat model's context", () => {
  it("is what its server says, asked without loading the model, and kept for while it can't say", async () => {
    loaded = { qwen: 131_072 };
    const chat = await follow();
    await chat.look();
    expect(context()).toBe("131072");
    expect(asked.map(String)).toEqual(["http://models.example.com/props?model=qwen&autoload=false"]);
    expect(await readModelContext(db, ADDRESS, "qwen")).toBe(131_072);
    // Unloaded since: what it said stands.
    [loaded, time] = [{}, time + 60_000];
    await chat.look();
    expect(asked).toHaveLength(2);
    expect(context()).toBe("131072");
  });

  it("is what was kept from the first moment, and sluis's own guess while the server never said", async () => {
    const chat = await follow();
    await chat.look();
    expect(context()).toBe("64000");
    chat.stop();
    await saveModelContext(db, ADDRESS, "qwen", 32_768, new Date(time));
    await follow();
    expect(context()).toBe("32768");
  });

  it("is asked again for another chat model, and one model's is never another's", async () => {
    loaded = { qwen: 131_072, small: 8_192 };
    const chat = await follow();
    await chat.look();
    await store.change({ set: { "ai.chat.model": "other" } });
    await chat.look();
    expect(context()).toBe("64000");
    await store.change({ set: { "ai.chat.model": "small" } });
    await chat.look();
    expect(context()).toBe("8192");
  });

  it("is asked before a terminal starts, once for starts right after each other", async () => {
    const chat = await follow();
    await chat.look();
    [loaded, time] = [{ qwen: 131_072 }, time + 60_000];
    await store.change({ set: { "terminals.kinds": [{ name: "Qwen", image: "qwen", setup: "", command: "qwen", files: [{ path: "~/.qwen/settings.json", text: '{ "size": "${variable:sluis.chatContext}" }' }], secrets: [], network: "addresses", addresses: [] }] } });
    const [kind] = (await chat.valuesFor("https://192.0.2.2:8443"))["terminals.kinds"];
    expect(kind?.files?.[0]?.text).toBe('{ "size": 131072 }');
    await chat.valuesFor("https://192.0.2.2:8443");
    expect(asked).toHaveLength(2);
  });

  it("leaves things as they are when the server can't be reached", async () => {
    following = await followChatContext({ db, keys: {}, store, send: () => Promise.reject(new Error("refused")) });
    await following.look();
    expect(context()).toBe("64000");
  });
});
