import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { trackWrites } from "./writes";

/** An app whose POST /api/apply waits until the test lets it go, like an apply talking to a tool. */
function appWithSlowApply() {
  const writes = trackWrites();
  const app = new Hono();
  app.use("*", writes.middleware);
  let release: () => void = () => undefined;
  const started = new Promise<void>((startedApply) => {
    app.post("/api/apply", async (c) => {
      startedApply();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return c.json({ applied: true });
    });
  });
  app.get("/api/items", (c) => c.json({ items: [] }));
  app.post("/api/drafts", (c) => c.json({ saved: true }));
  app.post("/agent/chat", (c) => c.json({ answer: "streaming" }));
  return { app, writes, started, release: () => release() };
}

describe("the changes under way when sluis stops", () => {
  it("lets an apply under way finish, and only then says the stop may go on", async () => {
    const { app, writes, started, release } = appWithSlowApply();
    const apply = app.request("/api/apply", { method: "POST" });
    await started;
    let finished = false;
    const finishing = writes.finish(5_000).then((cut) => {
      finished = true;
      return cut;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(finished).toBe(false);
    release();
    expect((await apply).status).toBe(200);
    expect(await finishing).toBe(0);
  });

  it("refuses a change that comes in once the stop has begun, in plain words, and still answers reads and the chat", async () => {
    const { app, writes } = appWithSlowApply();
    expect(await writes.finish(1_000)).toBe(0);
    const refused = await app.request("/api/drafts", { method: "POST" });
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { error: string }).error).toMatch(/sluis is stopping, so nothing was changed/);
    expect((await app.request("/api/items")).status).toBe(200);
    expect((await app.request("/agent/chat", { method: "POST" })).status).toBe(200);
  });

  it("gives up after the deadline and says how many changes were still under way", async () => {
    const { app, writes, started, release } = appWithSlowApply();
    void app.request("/api/apply", { method: "POST" });
    await started;
    expect(await writes.finish(30)).toBe(1);
    release();
  });

  it("doesn't count the chat, which streams for as long as the model writes", async () => {
    const writes = trackWrites();
    const app = new Hono();
    app.use("*", writes.middleware);
    let release: () => void = () => undefined;
    app.post("/agent/chat", async (c) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return c.json({});
    });
    const chat = app.request("/agent/chat", { method: "POST" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await writes.finish(1_000)).toBe(0);
    release();
    await chat;
  });

  it("counts the agent port's drafts the way desktop.ts mounts that port, which keeps its own answers", async () => {
    const writes = trackWrites();
    const inner = new Hono();
    let release: () => void = () => undefined;
    const started = new Promise<void>((startedDraft) => {
      inner.post("/internal/drafts", async (c) => {
        startedDraft();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return c.json({ drafted: true });
      });
    });
    inner.get("/internal/fails", () => {
      throw new Error("broken");
    });
    inner.notFound((c) => c.json({ error: "Nothing here. This port only reads and drafts." }, 404));
    inner.onError((_, c) => c.json({ error: "The agent's port failed." }, 500));
    const outer = new Hono();
    outer.use("*", writes.middleware);
    outer.mount("/", inner.fetch, { replaceRequest: false });
    expect(await (await outer.request("/nowhere")).json()).toEqual({ error: "Nothing here. This port only reads and drafts." });
    expect(await (await outer.request("/internal/fails")).json()).toEqual({ error: "The agent's port failed." });
    const draft = outer.request("/internal/drafts", { method: "POST" });
    await started;
    expect(await writes.finish(30)).toBe(1);
    release();
    expect((await draft).status).toBe(200);
  });

  it("counts a change that fails as done", async () => {
    const writes = trackWrites();
    const app = new Hono();
    app.use("*", writes.middleware);
    app.post("/api/apply", () => {
      throw new Error("the tool said no");
    });
    expect((await app.request("/api/apply", { method: "POST" })).status).toBe(500);
    expect(await writes.finish(1_000)).toBe(0);
  });
});
