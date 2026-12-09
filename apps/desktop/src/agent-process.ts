/**
 * The agent as a second process (PLAN.md milestone 25; CLAUDE.md, hard rule 3). It's started with the token of the api's internal port and where that port is, and nothing
 * else of this process: not its environment, not its database, not the settings' key. The agent's
 * code is never imported here (.dependency-cruiser.cjs).
 */
import { spawn } from "node:child_process";
import { resources } from "./resources";

/**
 * What the agent's process may inherit: enough to run Node and to log the way this process does.
 * On Windows Node needs a few more: SystemRoot for its network calls (Winsock looks there),
 * TEMP and TMP for a temporary folder, and USERPROFILE as the home folder. None holds a secret.
 */
const INHERITED = ["PATH", "HOME", "TMPDIR", "TZ", "LANG", "LOG_FORMAT", "OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_LOG_LEVEL", "SystemRoot", "TEMP", "TMP", "USERPROFILE"];

export interface AgentProcess {
  url: string;
  /** Ends it, and resolves when it's gone. */
  stop(): Promise<void>;
}

export function startAgent(options: {
  port: number;
  /** The api's internal port, on 127.0.0.1. */
  internalUrl: string;
  token: string;
  appUrl: string;
  env: Record<string, string | undefined>;
  onExit(code: number | null): void;
}): AgentProcess {
  const env: Record<string, string> = {};
  for (const name of INHERITED) {
    const value = options.env[name];
    if (value !== undefined) env[name] = value;
  }
  Object.assign(env, {
    AGENT_HOST: "127.0.0.1",
    AGENT_PORT: String(options.port),
    API_INTERNAL_URL: options.internalUrl,
    AGENT_INTERNAL_TOKEN: options.token,
    APP_URL: options.appUrl,
    // Its standard input is a pipe this process holds and never writes to: when this process
    // goes, however it goes, the pipe closes and the agent stops too.
    AGENT_STOP_WITH_STDIN: "true",
  });
  // From the repository: the agent's sources through tsx. In a built package: its one file.
  // windowsHide: Node is a console program, and the app's backend has no console to lend it, so
  // Windows would open a console window for the agent.
  const child = spawn(process.execPath, resources.agent.args, { cwd: resources.agent.cwd, env, stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
  let stopping = false;
  const exited = new Promise<void>((resolve) => {
    child.once("exit", (code) => {
      if (!stopping) options.onExit(code);
      resolve();
    });
    child.once("error", () => resolve());
  });
  return {
    url: `http://127.0.0.1:${options.port}`,
    stop: async () => {
      stopping = true;
      // Its standard input ending asks it to stop on every system. SIGTERM asks the same outside
      // Windows; on Windows Node's kill ends a process at once, so there it only comes if the
      // agent hasn't stopped in time.
      child.stdin?.end();
      if (process.platform !== "win32") child.kill("SIGTERM");
      const forced = setTimeout(() => child.kill("SIGKILL"), 6_000);
      await exited;
      clearTimeout(forced);
    },
  };
}
