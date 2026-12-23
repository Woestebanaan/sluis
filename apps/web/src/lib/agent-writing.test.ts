import { afterEach, describe, expect, it, vi } from "vitest";
import { improveDescription, suggestNewTitle, suggestTitle, writeNewDescription } from "./agent-writing";

/** The agent, answering every request with `status` and `body`; `asked` holds what it was sent. */
function agentAnswers(status: number, body: unknown) {
  const asked: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    asked.push({ path, body: JSON.parse(init.body as string) });
    return Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe("the agents that write a field", () => {
  it("ask their own address, and give the text under the field's name", async () => {
    const titles = agentAnswers(200, { title: "Pay with a gift card" });
    expect([await suggestTitle("As a shopper"), await suggestNewTitle("As a shopper")]).toEqual([{ text: "Pay with a gift card" }, { text: "Pay with a gift card" }]);
    expect(titles).toEqual([
      { path: "/agent/chat/title", body: { description: "As a shopper" } },
      { path: "/agent/chat/new-title", body: { description: "As a shopper" } },
    ]);

    const descriptions = agentAnswers(200, { description: "## Goal" });
    expect([await improveDescription("goal"), await writeNewDescription({ title: "Gift cards", notes: "at checkout" })]).toEqual([{ text: "## Goal" }, { text: "## Goal" }]);
    expect(descriptions).toEqual([
      { path: "/agent/chat/description", body: { description: "goal" } },
      { path: "/agent/chat/new-description", body: { title: "Gift cards", notes: "at checkout" } },
    ]);
  });

  it("give the question one asks first, and send what it asked before only when there is any", async () => {
    const asked = agentAnswers(200, { question: "Which shop?" });
    expect(await suggestTitle("As a shopper", undefined, [])).toEqual({ question: "Which shop?" });
    expect(await suggestTitle("As a shopper", undefined, [{ question: "Which shop?", answer: "The web shop" }])).toEqual({ question: "Which shop?" });
    expect(asked.map((one) => one.body)).toEqual([{ description: "As a shopper" }, { description: "As a shopper", asked: [{ question: "Which shop?", answer: "The web shop" }] }]);
  });

  it("say what the agent said when it refuses, and what to do when it says nothing of use", async () => {
    agentAnswers(503, { error: "No model is set up. Add one in Settings, under AI." });
    await expect(suggestTitle("x")).rejects.toMatchObject({ message: "No model is set up. Add one in Settings, under AI.", status: 503 });
    agentAnswers(502, "Bad gateway");
    await expect(improveDescription("x")).rejects.toMatchObject({ message: "The agent answered 502. Try again in a minute.", status: 502 });
    agentAnswers(200, { title: "A title where a description was asked for" });
    await expect(improveDescription("x")).rejects.toMatchObject({ message: "The agent's answer isn't a description. Reload the page; it may be newer than this tab." });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(suggestNewTitle("x")).rejects.toMatchObject({ message: "sluis doesn't answer: its backend has stopped. Start sluis again, then try once more.", status: 0 });
  });
});
