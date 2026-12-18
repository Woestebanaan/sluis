/**
 * Add on Settings › AI › MCP servers (PLAN.md M32, "On the Settings page"): a config pasted as other
 * programs keep it, read before anything is saved. It takes `{ "mcpServers": … }` as Claude
 * Desktop, Claude Code and Cursor write it, `{ "servers": … }` as VS Code does, and the servers
 * by name alone; comments and a comma left at the end are passed over, as an editor writes them.
 *
 * What it finds of each server is what the page shows: the line as it would be written, each
 * value of its environment and its headers, every one of which is proposed as a secret (my
 * "ok", 2026-12-14) unless it names one already or I mark it as plain, what it leaves out, and
 * what to look at: a version left as `@latest`, or what looks like a key in its arguments, which
 * sluis can't take out by itself. Nothing here reads a file or saves a secret: the page sends
 * the lines and the secrets' values to the api, which saves both or neither.
 */
import { checkMcpServer, holdsKey, secretsNamedIn, serverNameProblem, type McpServer } from "./mcp-servers";
import { secretNameSchema } from "./secrets";

/** A value of a server's environment or of its headers, as Add shows it. */
export interface PastedValue {
  part: "env" | "headers";
  key: string;
  value: string;
  /** The secret it's proposed to be saved as. None: it names a secret already, or it's empty. */
  secret?: string;
}

/** One server as Add read it. */
export interface PastedMcpServer {
  name: string;
  /** Its line, with every value as it was pasted. */
  line: Record<string, unknown>;
  values: PastedValue[];
  /** What it had that sluis doesn't take, each with why. */
  leftOut: string[];
  /** What to look at before adding it. */
  warnings: string[];
  /** Why it can't be added as it is: its name. Its line's own problems are `pastedLine`'s. */
  problems: string[];
}

export type PastedMcpServers = { servers: PastedMcpServer[] } | { problem: string };

/** What sluis takes of a server's line. */
const TAKEN = new Set(["type", "command", "args", "env", "url", "headers", "container"]);

/** What other clients write that sluis leaves out, and why. */
const LEFT_OUT: Record<string, string> = {
  cwd: "cwd is left out: sluis starts every server in a folder of its own.",
  disabled: "disabled is left out: a server here is there until you remove it, and each of its tools is off until you switch it on.",
  timeout: "timeout is left out: a call has 60 seconds.",
  autoApprove: "autoApprove is left out: sluis switches on no tool by itself. Tick the ones you want once it's added.",
  alwaysAllow: "alwaysAllow is left out: sluis switches on no tool by itself. Tick the ones you want once it's added.",
  envFile: "envFile is left out: sluis reads no file for a server. Give each variable in env.",
  description: "description is left out.",
};

/** The text without comments and without a comma before a closing bracket, its strings untouched. */
function withoutComments(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (inString) {
      out += char;
      if (char === "\\") out += text[++i] ?? "";
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const looksLikeServer = (value: unknown): boolean => isRecord(value) && ("command" in value || "url" in value || "serverUrl" in value);

/** The servers by name, wherever the pasted config keeps them. */
function serversIn(parsed: unknown): Record<string, unknown> | string {
  if (!isRecord(parsed)) return "Paste a config as an object: { \"mcpServers\": { \"name\": { … } } }.";
  if (isRecord(parsed.mcpServers)) return parsed.mcpServers;
  if (isRecord(parsed.servers)) return parsed.servers;
  if (isRecord(parsed.mcp) && isRecord(parsed.mcp.servers)) return parsed.mcp.servers;
  if (looksLikeServer(parsed)) return "That's one server without its name. Paste it as { \"mcpServers\": { \"name\": { … } } }, with a name such as playwright.";
  if (Object.keys(parsed).length > 0 && Object.values(parsed).every(looksLikeServer)) return parsed;
  return "There's no server in it. Paste a config as other programs take it: { \"mcpServers\": { \"name\": { \"command\": …, \"args\": [ … ] } } }.";
}

/** An argument that looks like it carries a key: `--api-key=…`, or `--token` before its value. */
function keyInArgs(args: readonly unknown[]): string | undefined {
  for (const [index, arg] of args.entries()) {
    if (typeof arg !== "string") continue;
    const flag = /^--?([A-Za-z0-9_.-]+)(=(.+))?$/.exec(arg);
    if (!flag || !holdsKey(flag[1]!)) continue;
    const value = flag[3] ?? (typeof args[index + 1] === "string" ? (args[index + 1] as string) : "");
    if (value !== "" && !value.startsWith("-") && secretsNamedIn(value).length === 0) return flag[1]!;
  }
  return undefined;
}

/** A secret's name for a value: the server's own when it has one to save, or the server's and the value's. */
function secretNameFor(server: string, key: string, alone: boolean, taken: Set<string>): string {
  const base = (alone ? server : `${server}.${key}`).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 60) || "mcp";
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  taken.add(name);
  return name;
}

/**
 * Reads a pasted config. `names`: the servers there are already, which a pasted one may not take,
 * and `secrets`: the secrets saved already, whose names a proposal doesn't take.
 */
export function readPastedMcpServers(text: string, existing: { names?: readonly string[]; secrets?: readonly string[] } = {}): PastedMcpServers {
  if (text.trim() === "") return { problem: "Paste a config, or write one." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(withoutComments(text));
  } catch {
    return { problem: "That isn't JSON that sluis can read. Paste the config as the other program has it, from its first { to its last }." };
  }
  const found = serversIn(parsed);
  if (typeof found === "string") return { problem: found };
  const names = new Set((existing.names ?? []).map((name) => name.toLowerCase()));
  const taken = new Set(existing.secrets ?? []);
  const servers: PastedMcpServer[] = [];
  for (const [name, entry] of Object.entries(found)) {
    const warnings: string[] = [];
    const leftOut: string[] = [];
    const problems: string[] = [];
    const nameProblem = serverNameProblem(name);
    if (nameProblem) problems.push(nameProblem);
    else if (names.has(name.toLowerCase())) problems.push(`There's a server called ${name} already. Give this one another name, or remove that one first.`);
    if (!isRecord(entry)) {
      servers.push({ name, line: {}, values: [], leftOut, warnings, problems: [...problems, `${name} isn't a server: give it a command or a url.`] });
      continue;
    }
    const line: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entry)) {
      if (key === "serverUrl" && !("url" in entry)) line.url = value;
      else if (key === "type" && value === "sse") line.type = value;
      else if (key === "type" && typeof value === "string" && !["stdio", "http", "streamable-http"].includes(value)) leftOut.push(`type ${value} is left out: sluis reads the server's command or its address.`);
      else if (TAKEN.has(key)) line[key] = value;
      else leftOut.push(LEFT_OUT[key] ?? `${key} is left out: sluis doesn't take it of a server.`);
    }
    const values: PastedValue[] = [];
    for (const part of ["env", "headers"] as const) {
      const record = line[part];
      if (!isRecord(record)) continue;
      for (const [key, value] of Object.entries(record)) if (typeof value === "string") values.push({ part, key, value });
    }
    const toSave = values.filter((value) => value.value.trim() !== "" && secretsNamedIn(value.value).length === 0);
    for (const value of toSave) value.secret = secretNameFor(name, value.key, toSave.length === 1, taken);
    const args = Array.isArray(line.args) ? line.args : [];
    if (args.some((arg) => typeof arg === "string" && /@latest$/.test(arg))) {
      warnings.push("@latest is a new program whenever npm has one. Name a version to keep the one you looked at, such as @playwright/mcp@0.0.87.");
    }
    const inArgs = keyInArgs(args);
    if (inArgs) warnings.push(`Its arguments give ${inArgs}, which looks like a key: every program on this computer can read a command's arguments. Give it in env, as a secret, if the server reads it from there.`);
    servers.push({ name, line, values, leftOut, warnings, problems });
  }
  if (servers.length === 0) return { problem: "There's no server in it." };
  return { servers };
}

/** How I answered for each value: saved as a secret under a name, or written as it is. By `part.key`. */
export type PastedChoices = Readonly<Record<string, { secret: string } | "plain">>;

export const pastedValueKey = (value: Pick<PastedValue, "part" | "key">): string => `${value.part}.${value.key}`;

/**
 * A pasted server's line as it would be written, with each value I chose to save as a secret
 * named in its place, the secrets to save, and what's wrong with either.
 */
export function pastedLine(server: PastedMcpServer, choices: PastedChoices): { line: Record<string, unknown>; secrets: { name: string; value: string }[]; problems: string[] } {
  const line: Record<string, unknown> = { ...server.line };
  const secrets: { name: string; value: string }[] = [];
  const problems: string[] = [...server.problems];
  for (const part of ["env", "headers"] as const) {
    if (isRecord(server.line[part])) line[part] = { ...server.line[part] };
  }
  for (const value of server.values) {
    const choice = choices[pastedValueKey(value)] ?? (value.secret ? { secret: value.secret } : "plain");
    if (choice === "plain" || !value.secret) continue;
    const name = secretNameSchema.safeParse(choice.secret);
    if (!name.success) {
      problems.push(`${value.key}: ${name.error.issues[0]?.message ?? "That isn't a name for a secret."}`);
      continue;
    }
    (line[value.part] as Record<string, unknown>)[value.key] = `\${secret:${name.data}}`;
    secrets.push({ name: name.data, value: value.value });
  }
  // The line's own check only once the names are right: a value left in place of a bad name is no news.
  if (problems.length === 0) {
    const checked = checkMcpServer(line);
    if ("problems" in checked) problems.push(...checked.problems);
  }
  return { line, secrets, problems };
}

/** The line as a pasted config shows it again, for a change of a server that's there. */
export const pastedConfigOf = (name: string, line: McpServer): string => JSON.stringify({ mcpServers: { [name]: line } }, null, 2);
