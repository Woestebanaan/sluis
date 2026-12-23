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
});
