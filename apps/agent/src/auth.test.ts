import { AGENT_TOKEN_HEADER } from "@planner/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { NOT_MY_APP, requireAppToken } from "./auth";

const TOKEN = "agent-token-0123456789abcdef0123";

describe("who the agent answers", () => {
  const app = new Hono().use("/agent/chat", requireAppToken(TOKEN)).post("/agent/chat", (c) => c.text("ok"));
  const post = (headers: Record<string, string>) => app.request("/agent/chat", { method: "POST", headers });

  it("answers the app that started it, which sends the internal token", async () => {
    expect((await post({ [AGENT_TOKEN_HEADER]: TOKEN })).status).toBe(200);
  });

  it("refuses anything else on the machine, and says where the chat is", async () => {
    const none = await post({});
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ error: NOT_MY_APP });
    expect((await post({ [AGENT_TOKEN_HEADER]: "wrong-token-0123456789abcdef0123" })).status).toBe(401);
    expect((await post({ [AGENT_TOKEN_HEADER]: TOKEN.slice(0, -1) })).status).toBe(401);
  });
});
