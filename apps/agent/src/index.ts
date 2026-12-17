/**
 * The agent: chat and MCP on :8090 (PLAN.md section 14), as a process the desktop app starts
 * (apps/desktop/src/agent-process.ts), and Playwright too.
 * It drafts and never changes a work item. Its only way to the planner is the api's internal port, which also
 * tells it which chat model the settings page names (PLAN.md milestone 24).
 */
import { serve } from "@hono/node-server";
import { log, startTelemetry } from "@planner/telemetry";
import { createInternalApi } from "@planner/tools";
import { createAgentApp } from "./app";
import { loadAgentEnv } from "./env";
import { learnByItself } from "./look-back";
import { settingsModel } from "./model";
import { ModelUse } from "./model-use";
import { logToolCall } from "./tracing";

function fail(error: unknown): never {
  log.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

try {
  const telemetry = startTelemetry("planner-agent", process.env);
  const env = loadAgentEnv(process.env);
  const api = createInternalApi({ baseUrl: env.api.url, token: env.api.token });
  const model = settingsModel(() => api.model());
  const use = new ModelUse();
  const app = createAgentApp({ env, api, model, use, tracer: telemetry.tracer, meter: telemetry.meter });
  // Looks back at a conversation that's over, while the person switched that on and nothing else is at the model.
  const learning = learnByItself({ api, model, use, onToolCall: logToolCall, tracer: telemetry.tracer, meter: telemetry.meter });

  const server = serve({ fetch: app.fetch, port: env.port, hostname: env.host }, ({ port }) => {
    log.info(`agent listening on :${port}. The chat model is the one the settings page names.`);
    // Says at start what the settings name, without failing when it's nothing or the api isn't up yet.
    api.model().then(
      ({ chat }) => log.info(chat ? `Chat model: ${chat.model} at ${chat.baseUrl}, reasoning effort ${chat.reasoningEffort}.` : "AI is off, so the agent doesn't answer. It answers once a chat model is set in Settings, under AI."),
      () => log.info("The api's internal port doesn't answer yet, so the chat model isn't known."),
    );
  });

  const inUse = (port: number, variable: string) => (error: NodeJS.ErrnoException) =>
    fail(error.code === "EADDRINUSE" ? `Port ${port} is already in use. Stop whatever is using it, or set ${variable} to another port.` : error);
  server.on("error", inUse(env.port, "AGENT_PORT"));

  const stop = () => {
    const forced = setTimeout(() => process.exit(0), 5_000);
    forced.unref();
    learning.stop();
    server.close(() => void telemetry.shutdown().finally(() => process.exit(0)));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  // Started by the desktop app, which holds the other end of standard input and never writes to
  // it: when it closes, that app is gone, even if it was killed and could stop nothing itself.
  if (env.stopWithStdin) process.stdin.on("end", stop).on("error", stop).resume();
} catch (error) {
  fail(error);
}
