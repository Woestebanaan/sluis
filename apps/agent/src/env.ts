/**
 * What the agent takes from the environment (PLAN.md section 5). It holds the internal token for
 * the api's agent port and nothing else secret: no database, no Jira or Azure DevOps token
 * (CLAUDE.md, hard rule 3). The chat model isn't here: it's named on the settings page, and the
 * agent asks the api for it (model.ts, PLAN.md milestone 24).
 *
 * It answers only whoever sends the internal token, which is the app that started it (auth.ts).
 * Started by the desktop app (apps/desktop, PLAN.md milestone 25), AGENT_HOST keeps it on
 * 127.0.0.1 and AGENT_STOP_WITH_STDIN ends it when that app is gone, however it went.
 */
import { z } from "zod";

export { effortSchema } from "@planner/core";

const optional = z.preprocess((value) => (value === "" ? undefined : value), z.string().optional());
const port = (fallback: number) => z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().positive().default(fallback));

const envSchema = z.object({
  /** Its own names: in development the agent reads the same .env as the api, whose PORT is 8080. */
  AGENT_PORT: port(8090),
  /** The address to listen on: 127.0.0.1 unless told otherwise. */
  AGENT_HOST: optional,
  /** "true": stop when standard input closes. The app that started the agent holds the other end, so the agent never outlives it. */
  AGENT_STOP_WITH_STDIN: optional,
  API_INTERNAL_URL: z.url({ error: "API_INTERNAL_URL has to be the address of the api's internal port, such as http://127.0.0.1:8781. The app that starts the agent sets it." }),
  AGENT_INTERNAL_TOKEN: z.string().min(16, { error: "AGENT_INTERNAL_TOKEN has to be set, to the same random value as the api's." }),
  /** Where the web app is, so the MCP endpoint's show_view can answer with a full link. */
  APP_URL: optional,
});

export interface AgentEnv {
  port: number;
  host: string;
  stopWithStdin?: boolean;
  /** The api's internal port, and the token for it: also the one every request to the agent carries. */
  api: { url: string; token: string };
  appUrl?: string;
}

export function loadAgentEnv(env: Record<string, string | undefined>): AgentEnv {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join("\n"));
  const values = parsed.data;
  return {
    port: values.AGENT_PORT,
    host: values.AGENT_HOST ?? "127.0.0.1",
    ...(values.AGENT_STOP_WITH_STDIN === "true" ? { stopWithStdin: true } : {}),
    api: { url: values.API_INTERNAL_URL.replace(/\/+$/, ""), token: values.AGENT_INTERNAL_TOKEN },
    ...(values.APP_URL ? { appUrl: values.APP_URL.replace(/\/+$/, "") } : {}),
  };
}
