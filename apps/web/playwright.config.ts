import { defineConfig, devices } from "@playwright/test";

const API_PORT = 18080;
const INTERNAL_PORT = 18081;
const AGENT_PORT = 18090;
const FAKE_LLM_PORT = 18099;
const WEB_PORT = 14173;
/** Opens only the in-memory api's agent port. Not a secret. */
const AGENT_TOKEN = "e2e-agent-token-not-a-secret";

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  // One api with one database serves every test, and the editing tests change it. One at a time keeps them apart.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: "chromium", testIgnore: /webkit\.spec\.ts$/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    // The desktop app's window is WebKit on a Mac and Linux: what it does differently from Chromium is tried there (e2e/webkit.spec.ts).
    { name: "webkit", testMatch: /webkit\.spec\.ts$/, use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      // Real routes on an in-memory database with the sample data. See apps/api/src/e2e-server.ts.
      command: "pnpm --filter @planner/api e2e:server",
      url: `http://127.0.0.1:${API_PORT}/api/meta`,
      // The chat model is a setting (PLAN.md milestone 24): this api's settings name the scripted one, and the agent asks it.
      // E2E_AGENT_URL: sluis's MCP server in a terminal on the pretend cluster is the real agent below.
      env: { PORT: String(API_PORT), INTERNAL_PORT: String(INTERNAL_PORT), AGENT_INTERNAL_TOKEN: AGENT_TOKEN, E2E_LLM_BASE_URL: `http://127.0.0.1:${FAKE_LLM_PORT}/v1`, E2E_AGENT_URL: `http://127.0.0.1:${AGENT_PORT}` },
      reuseExistingServer: !process.env.CI,
      stdout: "pipe",
    },
    {
      // A chat model that answers from a script. See apps/agent/test/fake-llm.ts.
      command: "pnpm --filter @planner/agent fake-llm",
      url: `http://127.0.0.1:${FAKE_LLM_PORT}/v1/models`,
      env: { FAKE_LLM_PORT: String(FAKE_LLM_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      // The real agent, on the fake model and the in-memory api's agent port.
      command: "pnpm --filter @planner/agent start",
      // Without the token the agent answers 401, which Playwright counts as up.
      url: `http://127.0.0.1:${AGENT_PORT}/agent/mcp`,
      env: {
        AGENT_PORT: String(AGENT_PORT),
        API_INTERNAL_URL: `http://127.0.0.1:${INTERNAL_PORT}`,
        AGENT_INTERNAL_TOKEN: AGENT_TOKEN,
      },
      reuseExistingServer: !process.env.CI,
    },
    {
      // The production build, since that's what the desktop app serves.
      command: `pnpm exec vite build && pnpm exec vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      // The agent answers only what carries its token: vite's proxy adds it, as the desktop app does.
      env: { API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`, AGENT_PROXY_TARGET: `http://127.0.0.1:${AGENT_PORT}`, AGENT_INTERNAL_TOKEN: AGENT_TOKEN },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
