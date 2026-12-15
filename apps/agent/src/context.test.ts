import { CONTEXT_WHEN_UNSAID } from "@planner/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm } from "../test/fake-llm";
import { askContext, contextSource, resultCharsOf } from "./context";

describe("the chat model's context, as its server says it", () => {
  let llm: FakeLlm;
  beforeAll(async () => {
    llm = await startFakeLlm({ contextTokens: 32_768 });
  });
  afterAll(async () => llm.close());

  it("is a slot's n_ctx from llama.cpp's /props, asked without loading the model", async () => {
    expect(await askContext({ baseUrl: llm.url, model: "fake" })).toBe(32_768);
    // Not loaded: it can't say now, and the model stays as it was.
    expect(await askContext({ baseUrl: llm.url, model: "fake-unloaded" })).toBeUndefined();
    // A model the server doesn't have, or a server that isn't llama.cpp: it doesn't say.
    expect(await askContext({ baseUrl: llm.url, model: "other" })).toBe("unsaid");
    expect(await askContext({ baseUrl: "not an address", model: "fake" })).toBe("unsaid");
    // Nothing answers: it can't say now.
    expect(await askContext({ baseUrl: "http://127.0.0.1:9/v1", model: "fake" })).toBeUndefined();
  });

  it("sends the model's key to the model's own address, and only there", async () => {
    const asked: { url: string; authorization: string | null }[] = [];
    const send: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify({ default_generation_settings: { n_ctx: 8_192 } }));
    };
    expect(await askContext({ baseUrl: "http://llm.example:8080/v1", model: "unsloth/Qwen4:Q6", apiKey: "k-123", send })).toBe(8_192);
    expect(asked).toEqual([{ url: "http://llm.example:8080/props?model=unsloth%2FQwen4%3AQ6&autoload=false", authorization: "Bearer k-123" }]);
  });

  it("is kept for five minutes once said, asked again while it isn't, and the one taken when the server never said", async () => {
    let now = 0;
    const answers: (number | "unsaid" | undefined)[] = [undefined, 131_072, 65_536, undefined];
    let asks = 0;
    const context = contextSource(async () => answers[asks++], () => now);
    expect(await context()).toBe(CONTEXT_WHEN_UNSAID);
    expect(await context()).toBe(131_072);
    now += 4 * 60_000;
    expect(await context()).toBe(131_072);
    expect(asks).toBe(2);
    now += 60_000;
    expect(await context()).toBe(65_536);
    now += 5 * 60_000;
    // It can't say now: what it said last still holds.
    expect(await context()).toBe(65_536);
    expect(asks).toBe(4);
  });

  it("sets the cut of a server's result at a tenth of it", async () => {
    expect(await resultCharsOf(async () => 131_072)()).toBe(39_000);
    expect(await resultCharsOf(undefined)()).toBe(19_000);
  });
});
