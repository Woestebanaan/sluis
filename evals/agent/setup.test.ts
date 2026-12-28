import { afterEach, describe, expect, it, vi } from "vitest";
import { apiOn, chatModel, fromHere, onlyThese, sampleData } from "./setup";

afterEach(() => vi.unstubAllEnvs());

describe("what the evals start from", () => {
  it("takes the chat model from the environment, and does without one only where the run may", () => {
    vi.stubEnv("LLM_BASE_URL", "http://127.0.0.1:8080/v1");
    vi.stubEnv("LLM_MODEL", "qwen");
    vi.stubEnv("LLM_API_KEY", "");
    expect(chatModel()).toMatchObject({ baseUrl: "http://127.0.0.1:8080/v1", model: "qwen", apiKey: undefined });
    vi.stubEnv("LLM_MODEL", "");
    expect(chatModel(false)).toBeUndefined();
  });

  it("says what to set and stops when a run needs a model and none is named", () => {
    vi.stubEnv("LLM_BASE_URL", "");
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    chatModel();
    expect(said.mock.calls[0]?.[0]).toMatch(/^Set LLM_BASE_URL and LLM_MODEL to the chat model/);
    expect(exit).toHaveBeenCalledWith(1);
    said.mockRestore();
    exit.mockRestore();
  });

  it("reads a path from where the command was typed, and keeps the cases --only names", () => {
    vi.stubEnv("INIT_CWD", "/somewhere");
    expect(fromHere("results.json")).toBe("/somewhere/results.json");
    expect(fromHere("/tmp/results.json")).toBe("/tmp/results.json");
    expect(onlyThese("a,b")).toEqual(new Set(["a", "b"]));
    expect(onlyThese(undefined)).toBeUndefined();
  });

  it("has the sample data with its sprints, read through the internal port in this process", async () => {
    const { db, close } = await sampleData();
    try {
      const api = apiOn(db);
      const meta = await api.meta();
      expect(JSON.stringify(meta)).toContain("Sprint 37");
      expect(JSON.stringify(meta)).toContain("Sprint 13");
    } finally {
      await close();
    }
    // Making the database takes seconds on a busy machine.
  }, 30_000);

  it("puts a GitHub Project beside it when asked: read like the others, and a change to an issue is a draft that waits", async () => {
    const { db, close } = await sampleData(true);
    try {
      const api = apiOn(db);
      const meta = await api.meta();
      expect(meta.projects.find((project) => project.source === "github")).toEqual({ source: "github", connection: "github", key: "acme/1", types: expect.arrayContaining([{ name: "Bug", kind: "bug", states: ["Todo", "In Progress", "Done", "No Status"] }]) });
      expect(meta.boards.find((board) => board.source === "github")).toEqual({ id: "gh:acme/1", source: "github", name: "Storefront", columns: ["Todo", "In Progress", "Done"] });
      // No iteration of a Project is read yet, and Sanne is known in GitHub by the issue that's hers.
      expect(meta.sprints.filter((sprint) => sprint.source === "github")).toEqual([]);
      expect(meta.people.find((person) => person.id === "sanne@example.com")?.tools).toEqual(["jira", "azure-devops", "github"]);

      const found = await api.query({ sources: ["github"], includeDrafts: true, limit: 50 });
      expect("rows" in found && found.rows.map((row) => row.id).sort()).toEqual(["gh:acme/storefront#12", "gh:acme/storefront#15", "gh:acme/storefront#18", "gh:acme/storefront#9"]);
      expect(await api.item("gh:acme/storefront#12")).toMatchObject({ id: "gh:acme/storefront#12", title: "Cart total is wrong after removing an item", state: "In Progress" });

      const tags = await api.tags();
      expect("tags" in tags && tags.tags.filter((tag) => tag.source === "github").map((tag) => tag.name).sort()).toEqual(["bug", "cart", "payments", "ux"]);

      // What the prompt says of GitHub (apps/agent/src/prompt.ts): the draft is made like any other. Only Apply is held back, in the app.
      const drafted = await api.proposeDrafts({ batchId: "bat_test", reason: "Asked for.", ops: [{ kind: "update", itemId: "gh:acme/storefront#12", fields: { state: "Done" } }] });
      expect(drafted).toMatchObject({ ok: true, drafts: [{ summary: expect.any(String) }] });
      expect(await api.drafts("gh:acme/storefront#12")).toMatchObject({ drafts: [{ itemId: "gh:acme/storefront#12" }] });
      // What cases.yaml's GitHub cases expect can be had: the open issues by the tool, the bugs counted by tool, a card moved, and a link to another tool's item.
      // Without the drafts above laid over them, as a case has them: its own drafts are the only ones.
      const open = await api.query({ where: "tool = github and status != done", includeDrafts: false, limit: 50 });
      expect("rows" in open && open.rows.map((row) => row.id).sort()).toEqual(["gh:acme/storefront#12", "gh:acme/storefront#15", "gh:acme/storefront#18"]);
      const bugs = await api.count({ query: { kinds: ["bug"] }, groupBy: ["tool"] });
      expect("groups" in bugs && bugs.groups).toEqual([{ tool: "azure-devops", items: 2 }, { tool: "jira", items: 2 }, { tool: "github", items: 1 }]);
      expect(await api.proposeDrafts({ batchId: "bat_test", reason: "Asked for.", ops: [{ kind: "move", itemId: "gh:acme/storefront#12", boardId: "gh:acme/1", column: "Done" }] })).toMatchObject({ ok: true });
      const link = { from: "gh:acme/storefront#18", to: "ado:azureDevOps/1207", type: "duplicates" as const, source: { system: "app" as const, rawType: "duplicates" } };
      expect(await api.proposeDrafts({ batchId: "bat_test", reason: "The same work.", ops: [{ kind: "local-link", relation: link }] })).toMatchObject({ ok: true });

      // And a state that isn't one of the Project's Status options comes back in words, as for the other tools.
      const refused = await api.proposeDrafts({ batchId: "bat_test", reason: "Asked for.", ops: [{ kind: "update", itemId: "gh:acme/storefront#12", fields: { state: "Closed" } }] });
      expect(refused).toMatchObject({ ok: false, problems: [{ message: `"Closed" isn't a status of Bug in acme/1. Use one of: Todo, In Progress, Done, No Status.` }] });
    } finally {
      await close();
    }
  }, 30_000);
});
