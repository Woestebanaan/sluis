/**
 * What the desktop spike takes from the environment (PLAN.md milestone 25): where its data is,
 * which ports it uses, all on 127.0.0.1, and, when an app's shell starts it, the key of this run
 * and whether it stops with that shell. No tool, token or model: those are the settings
 * page's. It reads no .env file itself: `pnpm dev` hands it what the repository's .env says.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { isTimeZone } from "@planner/core";
import { z } from "zod";
import { dataFolder, MAPPING_FILE } from "./folder";
import { checkedKey } from "./key";
import { resources } from "./resources";

const optional = z.preprocess((value) => (value === "" ? undefined : value), z.string().optional());
const port = (name: string, fallback: number) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number({ error: `${name} must be a port number.` }).int().min(1).max(65_535).default(fallback));

const envSchema = z.object({
  /** The app: the pages, /api and /agent. `pnpm dev` puts Vite in front of it (scripts/dev.mjs). */
  PORT: port("PORT", 8780),
  /** The agent's way in to the api: reads and drafts only, behind a token made at each start. */
  INTERNAL_PORT: port("INTERNAL_PORT", 8781),
  AGENT_PORT: port("AGENT_PORT", 8790),
  /** "off" leaves the agent's process out: the app works, and the chat says the agent isn't there. */
  SLUIS_AGENT: z.preprocess((value) => (value === "" ? undefined : value), z.enum(["on", "off"], { error: "SLUIS_AGENT must be on or off." }).default("on")),
  /** Other names the app answers to, such as a tunnel's. Without it only 127.0.0.1 and localhost. */
  SLUIS_HOSTS: optional,
  /** This run's key, when the shell that starts sluis made it, so it can open its window with it. Without it sluis makes one. */
  SLUIS_KEY: optional,
  /** "true": stop when standard input closes. The shell that started sluis holds the other end, so sluis never outlives it. */
  SLUIS_STOP_WITH_STDIN: optional,
  /** The web build to serve, when it isn't the one that comes with the code (resources.ts). */
  SLUIS_WEB_DIR: optional,
  MAPPING_CONFIG: optional,
});

export interface DesktopEnv {
  folder: string;
  port: number;
  internalPort: number;
  /** Undefined when SLUIS_AGENT is off. */
  agent?: { port: number };
  hosts: string[];
  /** Undefined when sluis is to make its own. */
  key?: string;
  /** Stop when standard input closes: the shell that started sluis is gone, even if it was killed. */
  stopWithStdin?: boolean;
  webRoot: string;
  /** The time zone the jobs' schedules are in: this machine's (Node reads it from the system, or from TZ). */
  timeZone: string;
  /**
   * A mapping.yaml from before the mapping was on the settings page: MAPPING_CONFIG, or the one
   * in the data folder when it's there. It's saved to the settings once, and not read after.
   */
  mappingFile?: string;
}

export function loadDesktopEnv(env: Record<string, string | undefined>): DesktopEnv {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join("\n"));
  const values = parsed.data;
  const ports = [values.PORT, values.INTERNAL_PORT, ...(values.SLUIS_AGENT === "on" ? [values.AGENT_PORT] : [])];
  if (new Set(ports).size !== ports.length) throw new Error("PORT, INTERNAL_PORT and AGENT_PORT have to differ: each is a listener of its own.");

  const machine = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeZone = machine && isTimeZone(machine) ? machine : "UTC";

  const folder = dataFolder(env);
  const inFolder = path.join(folder, MAPPING_FILE);
  const mappingFile = values.MAPPING_CONFIG ? path.resolve(values.MAPPING_CONFIG) : existsSync(inFolder) ? inFolder : undefined;
  return {
    folder,
    port: values.PORT,
    internalPort: values.INTERNAL_PORT,
    ...(values.SLUIS_AGENT === "on" ? { agent: { port: values.AGENT_PORT } } : {}),
    hosts: (values.SLUIS_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean),
    ...(values.SLUIS_KEY ? { key: checkedKey(values.SLUIS_KEY) } : {}),
    ...(values.SLUIS_STOP_WITH_STDIN === "true" ? { stopWithStdin: true } : {}),
    webRoot: values.SLUIS_WEB_DIR ? path.resolve(values.SLUIS_WEB_DIR) : resources.web,
    timeZone,
    ...(mappingFile ? { mappingFile } : {}),
  };
}
