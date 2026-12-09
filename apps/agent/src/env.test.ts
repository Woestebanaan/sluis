import { describe, expect, it } from "vitest";
import { loadAgentEnv } from "./env";

const base = { AGENT_INTERNAL_TOKEN: "0123456789abcdef0123", API_INTERNAL_URL: "http://127.0.0.1:8781" };

describe("the agent's settings", () => {
  it("need the internal token, which every request to the agent carries too", () => {
    expect(() => loadAgentEnv({ ...base, AGENT_INTERNAL_TOKEN: "" })).toThrow(/AGENT_INTERNAL_TOKEN/);
    expect(loadAgentEnv(base).api.token).toBe(base.AGENT_INTERNAL_TOKEN);
  });

  it("start without a chat model, and take none from the environment: it's named on the settings page", () => {
    const env = loadAgentEnv({ ...base, LLM_BASE_URL: "http://llama:8080/v1", LLM_MODEL: "qwen3.8-27b", LLM_API_KEY: "secret" });
    expect(env).not.toHaveProperty("llm");
    expect(JSON.stringify(env)).not.toMatch(/llama|secret/);
  });

  it("listen on the address the app that started the agent names, and stop with it", () => {
    const env = loadAgentEnv({ ...base, AGENT_HOST: "127.0.0.1" });
    expect(env.host).toBe("127.0.0.1");
    expect(env).not.toHaveProperty("stopWithStdin");
    expect(loadAgentEnv({ ...base, AGENT_STOP_WITH_STDIN: "true" }).stopWithStdin).toBe(true);
    expect(loadAgentEnv(base).host).toBe("127.0.0.1");
  });

  it("read their own port, not the api's, and need the api's internal port", () => {
    const env = loadAgentEnv({ ...base, PORT: "8080" });
    expect(env.port).toBe(8090);
    expect(env.api.url).toBe("http://127.0.0.1:8781");
    expect(() => loadAgentEnv({ AGENT_INTERNAL_TOKEN: base.AGENT_INTERNAL_TOKEN })).toThrow(/API_INTERNAL_URL/);
  });
});
