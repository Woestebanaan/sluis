/**
 * The chat model's context for the variable `sluis.chatContext` (PLAN.md M38): how many tokens a
 * request to it may hold, which a program in a terminal can't tell from the model's name. Its
 * server says it (llama.cpp's GET /props, `modelEfforts` in model-list.ts) and only while the
 * model is loaded, so what it said last is kept in the database and counts until it says again.
 *
 * Asked when sluis starts, when the chat model changes, when the Variables page is read and when
 * a terminal starts, at most once in half a minute, and never on a clock: each is a moment the
 * number is used. It never has the server load a model, which could push another one out. Only
 * the chat model's own address is asked, with its own key, as the agent's calls do. A server
 * that doesn't say leaves the variable at what core gives it then.
 */
import type { SettingsValues } from "@planner/core";
import { readModelContext, readModelKeyFor, safeErrorText, saveModelContext, type Db, type SettingsKeys } from "@planner/db";
import type { SettingsStore } from "@planner/settings";
import { log } from "@planner/telemetry";
import { modelEfforts } from "./model-list";

/** A terminal's start waits for the answer, so a server that's away can't hold it up for long. */
const TIMEOUT_MS = 3_000;
const ASK_AGAIN_MS = 30_000;

export interface ChatContextDeps {
  db: Db;
  keys: SettingsKeys;
  store: Pick<SettingsStore, "state" | "onChange" | "chatContext" | "valuesFor">;
  send?: typeof fetch;
  now?: () => Date;
}

export interface ChatContext {
  /** Asks the server, unless it was just asked. Done once the variable has what it said. Never fails. */
  look(): Promise<void>;
  /** The settings as a terminal on this cluster gets them (the store's), with the context asked first. */
  valuesFor(cluster: string): Promise<SettingsValues>;
  stop(): void;
}

export async function followChatContext(deps: ChatContextDeps): Promise<ChatContext> {
  const { db, store } = deps;
  const now = deps.now ?? (() => new Date());
  const chat = () => {
    const { "ai.chat.address": address, "ai.chat.model": model } = store.state().values;
    return address && model ? { address, model } : undefined;
  };
  /** Only while it's still the chat model: another may have been chosen while this one's server answered. */
  const tell = (said: { address: string; model: string; tokens: number }): void => {
    const is = chat();
    if (is?.address === said.address && is.model === said.model) store.chatContext(said);
  };

  const tellKept = async (): Promise<void> => {
    const about = chat();
    const tokens = about && (await readModelContext(db, about.address, about.model));
    if (about && tokens) tell({ ...about, tokens });
  };
  const ask = async (about: { address: string; model: string }): Promise<void> => {
    await tellKept();
    const apiKey = await readModelKeyFor(db, deps.keys, store.state().values, "chat", about.address);
    const { context } = await modelEfforts({ baseUrl: about.address, model: about.model, apiKey, send: deps.send, timeoutMs: TIMEOUT_MS });
    if (!context) return;
    await saveModelContext(db, about.address, about.model, context, now());
    tell({ ...about, tokens: context });
  };
  const warn = (error: unknown) => log.warn(`Couldn't find out the chat model's context, so sluis.chatContext stays as it was: ${safeErrorText(error)}`);

  let asked: { about: string; at: number; answer: Promise<void> } | undefined;
  const look = (): Promise<void> => {
    const about = chat();
    if (!about) return Promise.resolve();
    const [key, at] = [`${about.address} ${about.model}`, now().getTime()];
    if (asked?.about !== key || at - asked.at >= ASK_AGAIN_MS) asked = { about: key, at, answer: ask(about).catch(warn) };
    return asked.answer;
  };

  // What was said before this start counts from the first moment; the server is asked meanwhile.
  await tellKept().catch(warn);
  const stop = store.onChange(({ ids }) => {
    if (ids.includes("ai.chat.address") || ids.includes("ai.chat.model")) void look();
  });
  void look();

  return {
    look,
    valuesFor: async (cluster) => {
      await look();
      return store.valuesFor(cluster);
    },
    stop,
  };
}
