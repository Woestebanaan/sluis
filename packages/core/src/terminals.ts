/**
 * Terminals (PLAN.md M31): what the settings, the api and the page share about where a terminal
 * may run and what starts in it. Pure. kubectl's files as the setting writes them, a context I
 * enabled, a cluster's row on the settings page, which says how a context signs in and never
 * with what (CLAUDE.md, hard rules 7 and 9), and a kind of terminal: the image it starts from,
 * its setup and command, its program's own config files, the secrets I added to it by name, the
 * network it gets, and the MCP servers sluis passes through to it.
 */
import { z } from "zod";
import { fillSecrets, secretsNamedIn, serverNameProblem } from "./mcp-servers";
import { secretNameSchema, type SecretUser } from "./secrets";
import { inJson, variableReference, variablesNamedIn } from "./variables";

/** kubectl's file to start with, as kubectl has it when nothing says otherwise. */
export const DEFAULT_KUBECONFIG: readonly string[] = ["~/.kube/config"];

/** The namespace Settings › Terminals' kubectl makes ready (`makeReadyCommands`). */
export const TERMINALS_NAMESPACE = "sluis";

const kubeconfigPathSchema = z
  .string()
  .trim()
  .min(1, { error: "Give a file's path, such as ~/.kube/config." })
  .max(1024, { error: "That's too long for a file's path." });

/** kubectl's files, read in this order: the first to name a cluster, a user or a context wins, as with kubectl. */
export const kubeconfigFilesSchema = z
  .array(kubeconfigPathSchema)
  .min(1, { error: "Name at least one file, such as ~/.kube/config." })
  .max(16, { error: "That's more files than sluis reads: name at most 16." });

/** What separates two files in the variable KUBECONFIG: a colon, and a semicolon on Windows, where a path has colons of its own. */
export type KubeconfigSeparator = ":" | ";";

/** The files as the variable KUBECONFIG writes them. */
export const kubeconfigText = (files: readonly string[], separator: KubeconfigSeparator): string => files.join(separator);

/** The files of a line written as the variable KUBECONFIG is. Empty names are passed over, as kubectl does. */
export const kubeconfigFiles = (text: string, separator: KubeconfigSeparator): string[] =>
  text
    .split(separator)
    .map((file) => file.trim())
    .filter((file) => file !== "");

/** The NetworkPolicy the namespace's file makes, which lets nothing through by itself. Where it's found, the namespace was made ready. */
export const NOTHING_BY_ITSELF = "sluis-nothing-by-itself";

/**
 * The ranges "the internet" leaves out: where a cluster's own machines and my own network are.
 * Private networks, link-local addresses (a cloud's metadata service among them) and the range
 * providers share.
 */
export const privateRanges = (): readonly string[] => ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"];

/** An address a terminal may reach: a range of IPv4 addresses, and a TCP port when only one is meant. */
export interface NetworkAddress {
  cidr: string;
  port?: number;
}

/** What a terminal's container may reach, as its cluster is asked: nothing, not even a name looked up; the addresses listed; or every address but the private ranges. */
export type TerminalNetwork = { kind: "none" } | { kind: "internet" } | { kind: "addresses"; to: readonly NetworkAddress[] };

/** A name a terminal may reach, such as `model.example.com`, and a TCP port when only one is meant. */
export interface NetworkName {
  name: string;
  port?: number;
}

const ADDRESS = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?(?::(\d{1,5}))?$/;
/** A name with a dot in it, ending in a word that starts with a letter, so an address is never read as one. */
const NAME = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)\.?(?::(\d{1,5}))?$/i;
const NOT_AN_ADDRESS = "Give an address as 192.0.2.10, a range as 192.0.2.0/24 or a name as model.example.com, and a port after a colon: model.example.com:443.";

/** An address as a kind of terminal lists it: `192.0.2.10`, `192.0.2.0/24`, and either with `:443`. Nothing for a text that isn't one. */
export function networkAddressOf(text: string): NetworkAddress | undefined {
  const match = ADDRESS.exec(text.trim());
  if (!match) return undefined;
  const [, a, b, c, d, prefix, port] = match;
  if ([a, b, c, d].some((part) => Number(part) > 255)) return undefined;
  if (prefix !== undefined && Number(prefix) > 32) return undefined;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65_535)) return undefined;
  return { cidr: `${Number(a)}.${Number(b)}.${Number(c)}.${Number(d)}/${prefix === undefined ? 32 : Number(prefix)}`, ...(port !== undefined ? { port: Number(port) } : {}) };
}

/**
 * A name as a kind of terminal or a start lists it: `model.example.com`, and with `:443`. A
 * cluster's network rule knows addresses alone, so the terminal's container looks a name up once
 * it's up, as its programs would, by the cluster's name server, and the addresses it finds then
 * are what it reaches (2026-12-18: "Can you also add support for FQDN's in the listed address?",
 * and "the network settings should be from the perspective of the terminal"). A cluster's own
 * names, such as a service's `name.namespace.svc.cluster.local`, are names like any other.
 * Nothing for an address or a text that isn't a name.
 */
export function networkNameOf(text: string): NetworkName | undefined {
  const match = NAME.exec(text.trim());
  if (!match) return undefined;
  const [, name = "", port] = match;
  if (name.length > 253) return undefined;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65_535)) return undefined;
  return { name: name.toLowerCase(), ...(port !== undefined ? { port: Number(port) } : {}) };
}

/** What's wrong with an entry of a network's list, in words for the page; nothing for an address or a name. */
export function networkEntryProblem(text: string): string | undefined {
  // A variable without a value: the kind says so, and a terminal of it doesn't start (variables.ts).
  if (variablesNamedIn(text).length > 0) return undefined;
  if (networkAddressOf(text) || networkNameOf(text)) return undefined;
  if (text.includes("*")) return `${text.trim()}: a name with * in it can't be looked up. List each name.`;
  return `${text.trim()} is no address or name. ${NOT_AN_ADDRESS}`;
}

/** A network's list as a kind or a start has it: addresses, ranges and names. An empty one reaches nothing. */
export const networkEntriesSchema = z
  .array(
    z
      .string()
      .trim()
      .superRefine((text, context) => {
        const problem = networkEntryProblem(text);
        if (problem) context.addIssue({ code: "custom", message: problem });
      }),
  )
  .max(64, { error: "That's more addresses than a terminal's network takes: list at most 64." });

/** Words for a network's list, from text as the page takes it: commas or spaces between. */
export const networkEntriesOf = (text: string): string[] =>
  text
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);

/** Said wherever a terminal's list is empty: in Settings for a kind, and in New terminal for a start (2026-12-18). */
export const NOTHING_LISTED_WARNING = "Nothing is listed, so it reaches nothing and looks no name up: a program that installs something, or asks a model's server as Claude Code and Qwen Code do, won't work.";

/**
 * The two networks a kind of terminal chooses from, and what each means. There was a third, None,
 * until 2026-12-19 ("its the same as an empty list of addresses listed"): an empty list is that.
 */
export const TERMINAL_NETWORKS = ["addresses", "internet"] as const;
export type TerminalNetworkKind = (typeof TERMINAL_NETWORKS)[number];
export const TERMINAL_NETWORK_WORDS: Record<TerminalNetworkKind, { label: string; description: string }> = {
  addresses: { label: "The addresses listed", description: "It reaches only these, and the cluster's name server. A name is looked up in the terminal when it starts, as its programs would, and reaches the addresses found then." },
  internet: { label: "The internet", description: "It reaches every address but the private ranges, where the cluster's machines and your own network are." },
};

/** The name a program looks for a secret under, in its environment. `SLUIS_` is the lines' own. */
const environmentNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, { error: "Give the name the program looks for it under, such as CLAUDE_CODE_OAUTH_TOKEN: letters, digits and underscores." })
  .refine((name) => !/^SLUIS_/i.test(name) && !["TERM", "PATH", "HOME"].includes(name.toUpperCase()), { error: "That name is taken by the container itself. Choose another." });

/** A secret I added to a kind of terminal or to one start: which of Settings › Secrets, and under what name in the container. Never its value. */
const terminalSecretSchema = z.strictObject({ as: environmentNameSchema, secret: secretNameSchema });
export type TerminalSecret = z.infer<typeof terminalSecretSchema>;

const oneOfEach = (secrets: readonly TerminalSecret[]) => new Set(secrets.map((secret) => secret.as)).size === secrets.length;
export const terminalSecretsSchema = z.array(terminalSecretSchema).max(32, { error: "That's more secrets than a terminal takes: add at most 32." }).refine(oneOfEach, { error: "Two secrets have the same name in the container. Give each its own." });

/**
 * What else a kind puts in its container's environment, beside its secrets (2026-12-19): a name
 * to a text, which may name variables of sluis's. Plain text in settings.jsonc, so never a secret
 * (CLAUDE.md, hard rule 7): one is added by its name, in `secrets`, and a name is in one of the two.
 */
const terminalEnvironmentSchema = z
  .record(
    z.string(),
    z
      .string()
      .max(4000, { error: "A text in the environment is at most 4,000 characters." })
      .refine((text) => !text.includes("${secret:"), { error: 'A secret goes under "secrets" instead, such as { "as": "OPENAI_API_KEY", "secret": "chat.key" }, and not in "env".' }),
  )
  .superRefine((env, ctx) => {
    for (const name of Object.keys(env)) for (const issue of environmentNameSchema.safeParse(name).error?.issues ?? []) ctx.addIssue({ code: "custom", path: [name], message: issue.message });
    if (Object.keys(env).length > 64) ctx.addIssue({ code: "custom", message: "That's more than a terminal's environment takes: give at most 64 texts." });
  });

/**
 * A kind's config file (2026-12-18): its program's own settings, such as Claude Code's
 * `~/.claude/settings.json` or Qwen Code's `~/.qwen/settings.json`, as text. sluis writes it into
 * the container at its path before the setup runs, `~` being the container's home. It's kept as
 * plain text in settings.jsonc, so it holds no secret (CLAUDE.md, hard rule 7), only the name of
 * one, as `${secret:name}`, which is filled in on its way into the container (`fillFileSecrets`).
 * A secret goes into the environment too, from the kind's Environment.
 */
/** The most config files a kind writes, and the most characters one holds. */
const MOST_CONFIG_FILES = 8;
const CONFIG_FILE_LONGEST = 64_000;

/** What's wrong with a config file's path, in words; nothing when it's one sluis writes. */
export function configFilePathProblem(path: string): string | undefined {
  if (!path.startsWith("~/") && !path.startsWith("/")) return "Give a config file's path from the container's home, as ~/.claude/settings.json, or from its root, as /etc/app.conf.";
  if (/[\0\n\r]/.test(path)) return "A config file's path is one line.";
  const parts = path.split("/").slice(1);
  if (parts.some((part) => part === "." || part === "..")) return "A config file's path names no . or .. folder: write it out.";
  if (parts.length === 0 || parts.at(-1) === "") return "A config file's path ends in the file's name, as ~/.claude/settings.json.";
  if (/^\/(sluis|workspace)(\/|$)/.test(path)) return `${path.split("/").slice(0, 2).join("/")} is sluis's own in the container: a config file goes elsewhere, such as in the home folder.`;
  return undefined;
}

/** A file whose name says JSON: it's checked as strict JSON, which Claude Code's settings file is. */
const isJsonFile = (path: string): boolean => /\.json$/i.test(path);

const terminalConfigFileSchema = z
  .strictObject({
    path: z
      .string()
      .trim()
      .min(1, { error: "Give the config file's path, such as ~/.claude/settings.json." })
      .max(500, { error: "That's too long for a config file's path." })
      .superRefine((path, ctx) => {
        const problem = configFilePathProblem(path);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }),
    text: z.string().max(CONFIG_FILE_LONGEST, { error: `A config file holds at most ${CONFIG_FILE_LONGEST.toLocaleString("en-US")} characters.` }),
  })
  .superRefine((file, ctx) => {
    if (!isJsonFile(file.path)) return;
    try {
      JSON.parse(file.text);
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["text"], message: `${file.path} isn't strict JSON: ${error instanceof Error ? error.message : String(error)}. Strict JSON has no comments and no comma after the last entry.` });
    }
  });
export type TerminalConfigFile = z.infer<typeof terminalConfigFileSchema>;

const terminalConfigFilesSchema = z
  .array(terminalConfigFileSchema)
  .max(MOST_CONFIG_FILES, { error: `That's more config files than a pod writes: keep at most ${MOST_CONFIG_FILES}.` })
  .refine((files) => new Set(files.map((file) => file.path)).size === files.length, { error: "Two config files have the same path. Keep one of them." });

/** A path as a shell line can write it: as it is, and for one in the home folder by `$HOME` or root's. */
function shellSpellings(path: string): string[] {
  if (!path.startsWith("~/")) return [path];
  const rest = path.slice(2);
  return [path, `$HOME/${rest}`, `\${HOME}/${rest}`, `/root/${rest}`];
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The config files a kind's setup or command writes over, by a copy or a move to it, `>` or
 * `tee` without `-a`: the program finds what the setup leaves there, not the kind's text, as a
 * Qwen Code kind's setup did until 2026-12-18 (`cp /sluis/mcp.json ~/.qwen/settings.json`).
 * Reading one, or adding to one with `>>`, is no write over it.
 */
export function configFilesOverwritten(profile: Pick<TerminalProfile, "setup" | "command" | "files">): string[] {
  const lines = `${profile.setup}\n${profile.command}`;
  return (profile.files ?? [])
    .map((file) => file.path)
    .filter((path) => {
      const at = `["']?(?:${shellSpellings(path).map(escaped).join("|")})["']?`;
      const ends = String.raw`(?=\s*(?:$|[;&|)]))`;
      return [
        new RegExp(String.raw`(?:^|[^>])\d?>\|?\s*${at}${ends}`, "m"),
        new RegExp(String.raw`\b(?:cp|mv|install|ln)\b[^;&|\n]*\s${at}${ends}`, "m"),
        new RegExp(String.raw`\btee\b(?![^;&|\n]*\s(?:-a|--append)\b)[^;&|\n]*\s${at}${ends}`, "m"),
      ].some((write) => write.test(lines));
    });
}

/** The secrets a kind's config files name as `${secret:name}`, each once, with the files that name it. */
export function secretsInFiles(files: readonly TerminalConfigFile[] | undefined): { secret: string; paths: string[] }[] {
  const found = new Map<string, string[]>();
  for (const file of files ?? []) for (const secret of secretsNamedIn(file.text)) found.set(secret, [...(found.get(secret) ?? []), file.path]);
  return [...found].map(([secret, paths]) => ({ secret, paths }));
}

/**
 * A kind's config files with each secret they name filled in, for one start (2026-12-19). What
 * this answers goes into the container and nowhere else (CLAUDE.md, hard rule 7): the setting,
 * the terminal's row, the page and the agent keep the name. In a JSON file a value is written as
 * JSON has it, since its reference stands inside a text there.
 */
export function fillFileSecrets(files: readonly TerminalConfigFile[] | undefined, values: ReadonlyMap<string, string>): TerminalConfigFile[] {
  const asJson = new Map([...values].map(([name, value]) => [name, inJson(value)]));
  return (files ?? []).map((file) => ({ ...file, text: fillSecrets(file.text, isJsonFile(file.path) ? asJson : values) }));
}

/**
 * The first config file of a kind, or text in its environment, that holds the value of a saved
 * secret, which would then be plain text in settings.jsonc (CLAUDE.md, hard rule 7), in words. A
 * value shorter than eight characters is passed over: it's no key, and it's in many a text by chance.
 */
export function secretWrittenOut(profiles: readonly Pick<TerminalProfile, "name" | "files" | "env">[], values: Iterable<string>): string | undefined {
  const secrets = [...values].filter((value) => value.length >= 8);
  const holdsOne = (text: string) => secrets.some((value) => text.includes(value));
  for (const profile of profiles) {
    const file = profile.files?.find((one) => holdsOne(one.text));
    if (file) return `${file.path} in ${profile.name} holds the value of a saved secret, and a config file is kept as plain text in settings.jsonc. Write \${secret:name} there instead, with the name it has under Secrets: sluis fills it in when a terminal starts.`;
    const [name] = Object.entries(profile.env ?? {}).find(([, text]) => holdsOne(text)) ?? [];
    if (name) return `${name} in ${profile.name}'s environment holds the value of a saved secret, and a text there is kept as plain text in settings.jsonc. Add it as a secret instead, with the name it has under Secrets.`;
  }
  return undefined;
}

/**
 * The MCP servers sluis passes through to a terminal, each a tree of its tools ticked for one
 * start (PLAN.md M31, "sluis's MCP server in a terminal"; M32, "In a terminal"). A program in the
 * container finds them in /sluis/mcp.json and reaches each through /sluis/mcp, over sluis's own
 * connection to the container: no network, and only while sluis runs. sluis's own, listed here,
 * is the agent's MCP endpoint, which reads work items and drafts, and never applies (CLAUDE.md,
 * rule 3). The others are the servers I added under Settings › AI › MCP servers, by their names
 * (`serverNameProblem`), whose tools the api knows from its last look at each.
 */
const TERMINAL_MCP_SERVERS = ["sluis"] as const;
export type TerminalMcpServer = (typeof TERMINAL_MCP_SERVERS)[number];
export const TERMINAL_MCP_WORDS: Record<TerminalMcpServer, { label: string; description: string }> = {
  sluis: { label: "sluis's MCP server", description: "Reads work items and drafts changes, which you apply." },
};
/**
 * What each server offers a terminal, in groups, for the tree that switches each tool (PLAN.md
 * M31). `size` is a tool's description and input schema in characters, as the server lists it
 * (measured 2026-12-14 from the agent's MCP endpoint; apps/agent's tests hold it to the tools
 * it lists): what it takes of a program's context, said in tokens by `aboutTokens`.
 * `byDefault`: on when the server is switched on. A tool the server gains later is off in the
 * kinds there are until it's ticked.
 */
export interface TerminalMcpTool {
  name: string;
  words: string;
  size: number;
  byDefault: boolean;
}
export const TERMINAL_MCP_TOOLS: Record<TerminalMcpServer, { label: string; tools: TerminalMcpTool[] }[]> = {
  sluis: [
    {
      label: "Read",
      tools: [
        { name: "search_work_items", words: "Finds work items by their fields or text.", size: 4782, byDefault: true },
        { name: "count_work_items", words: "Counts them, per assignee, status or another field.", size: 5663, byDefault: true },
        { name: "get_work_item", words: "One item whole, with its last comments.", size: 796, byDefault: true },
        { name: "traverse", words: "The items around one, through parents and links.", size: 734, byDefault: true },
        { name: "analyze_item", words: "Looks for one item's duplicates.", size: 723, byDefault: true },
        { name: "list_drafts", words: "The drafts that wait for you.", size: 603, byDefault: true },
        { name: "list_tags", words: "The tags and labels in use.", size: 766, byDefault: true },
      ],
    },
    {
      label: "Draft",
      tools: [
        { name: "propose_changes", words: "Drafts changes to items, which you apply.", size: 6056, byDefault: true },
        { name: "propose_work_item", words: "Drafts a new item.", size: 2362, byDefault: true },
        { name: "edit_draft", words: "Changes a draft that waits.", size: 3260, byDefault: true },
      ],
    },
    {
      label: "Show",
      tools: [{ name: "show_view", words: "A link to a graph, board or list in sluis.", size: 5744, byDefault: false }],
    },
  ],
};
/** About how many tokens of a program's context so many characters of tools take: JSON's own rate, about 3.5 a token, to the nearest 50. */
export const aboutTokens = (characters: number): number => Math.max(50, Math.round(characters / 3.5 / 50) * 50);

/** Every tool a server has, in the tree's order. */
export const mcpToolsOf = (server: TerminalMcpServer): TerminalMcpTool[] => TERMINAL_MCP_TOOLS[server].flatMap((group) => group.tools);
/** The tools a server has on when it's switched on. */
export const defaultMcpTools = (server: TerminalMcpServer): string[] => mcpToolsOf(server).filter((tool) => tool.byDefault).map((tool) => tool.name);
/**
 * The tools of sluis's own MCP server that are on, in the tree's order: every one but those
 * switched off in Settings › AI › MCP servers (`ai.mcp.sluisToolsOff`). Another MCP client, and a
 * terminal's program, reach these alone; the chat and the fields' agents keep their own.
 */
export const sluisToolsOn = (off: readonly string[]): string[] =>
  mcpToolsOf("sluis")
    .map((tool) => tool.name)
    .filter((name) => !off.includes(name));

/** Where a program finds them, in the `mcpServers` shape Claude Code and Qwen Code read; written in every container, empty when none is on. */
export const MCP_CONFIG_PATH = "/sluis/mcp.json";
/** The variable in the container that holds the token the MCP servers open with: one for every terminal. */
export const MCP_TOKEN_NAME = "SLUIS_MCP_TOKEN";

/**
 * The MCP servers sluis passes through to a terminal, each with its tools that are on:
 * `{ "sluis": ["search_work_items", …] }`. A server that isn't there is off, and so is a tool
 * that isn't listed. A name the server doesn't have (any more) is kept and does nothing.
 */
/** The most servers one start passes through, sluis's own among them. */
const MOST_TERMINAL_SERVERS = 16;

export const terminalMcpSchema = z
  .record(
    z.string(),
    z
      // As a server gives a tool's name (mcp-servers.ts): at most 128, never a space.
      .array(z.string().regex(/^\S{1,128}$/, { error: "A tool's name is at most 128 characters without a space, such as search_work_items." }))
      .min(1, { error: "List at least one tool, or leave the server out to switch it off." })
      .max(128)
      .refine((tools) => new Set(tools).size === tools.length, { error: "A tool is listed twice. Leave one out." }),
  )
  .superRefine((mcp, ctx) => {
    const names = Object.keys(mcp);
    if (names.length > MOST_TERMINAL_SERVERS) ctx.addIssue({ code: "custom", message: `A terminal takes at most ${MOST_TERMINAL_SERVERS} MCP servers.` });
    for (const name of names) {
      const problem = isSluisServer(name) ? undefined : serverNameProblem(name);
      if (problem) ctx.addIssue({ code: "custom", message: problem, path: [name] });
    }
  });
export type TerminalMcp = z.infer<typeof terminalMcpSchema>;

/** Whether a server in a terminal's list is sluis's own, which sluis knows the tools of; any other is one I added. */
export const isSluisServer = (server: string): server is TerminalMcpServer => (TERMINAL_MCP_SERVERS as readonly string[]).includes(server);

/**
 * The servers that are on, sluis's own first and then the others as they were ticked: sluis's
 * own with a tool on that it has, another with any tool on. Whether another still has that
 * tool is the api's to say, from its last look at it.
 */
export const mcpServersOn = (mcp: TerminalMcp): string[] => [
  ...TERMINAL_MCP_SERVERS.filter((server) => mcpToolsOn(mcp, server).length > 0),
  ...Object.keys(mcp).filter((server) => !isSluisServer(server) && (mcp[server]?.length ?? 0) > 0),
];
/** sluis's own tools that are on, in the tree's order. */
export const mcpToolsOn = (mcp: TerminalMcp, server: TerminalMcpServer): TerminalMcpTool[] => mcpToolsOf(server).filter((tool) => mcp[server]?.includes(tool.name));
/** The names of a server's tools that are on: of sluis's own, those it has. */
export const mcpToolNamesOn = (mcp: TerminalMcp, server: string): string[] => (isSluisServer(server) ? mcpToolsOn(mcp, server).map((tool) => tool.name) : [...(mcp[server] ?? [])]);
/** The servers that are on with their tools, and nothing else: what a terminal keeps of a start. */
export const mcpInUse = (mcp: TerminalMcp): TerminalMcp => Object.fromEntries(mcpServersOn(mcp).map((server) => [server, mcpToolNamesOn(mcp, server)]));
/** With a server's tools that are on changed: none takes the server out, which switches it off. */
export function withMcpTools(mcp: TerminalMcp, server: string, tools: readonly string[]): TerminalMcp {
  const { [server]: _before, ...rest } = mcp;
  return tools.length > 0 ? { ...rest, [server]: [...tools] } : rest;
}

/**
 * A kind of terminal, which the plan calls a profile: what New terminal offers under Start. The
 * image it starts from, the lines that set it up, the command that runs, its program's own
 * config files, the secrets I added to it, the network it gets, and its limits. Not the MCP
 * servers sluis passes through: those are chosen at each start, in New terminal alone
 * (2026-12-14). Its config files are set here alone, and not for one start (2026-12-18).
 */
export const terminalProfileSchema = z
  .strictObject({
    name: z.string().trim().min(1, { error: "Give the pod a name, such as Shell." }).max(60, { error: "A pod's name is at most 60 characters." }),
    image: z
      .string()
      .trim()
      .min(1, { error: "Name the image it starts from, such as docker.io/library/debian:13." })
      .max(500)
      .regex(/^\S+$/, { error: "An image's name has no spaces: docker.io/library/debian:13." }),
    setup: z.string().max(8000, { error: "The setup is at most 8,000 characters. Put a longer one into the image." }).default(""),
    command: z.string().trim().min(1, { error: "Give the command that runs, such as bash." }).max(4000),
    /** Its program's own settings, written in before the setup. Left out of a kind that has none, as kinds saved before 2026-12-18 are. */
    files: terminalConfigFilesSchema.optional(),
    secrets: terminalSecretsSchema.default([]),
    /** The texts in its environment. Left out of a kind that has none, as kinds saved before 2026-12-19 are. */
    env: terminalEnvironmentSchema.optional(),
    /** What New terminal starts with; a start can choose another (2026-12-18). */
    network: z.enum(TERMINAL_NETWORKS).default("addresses"),
    addresses: networkEntriesSchema.default([]),
    memoryGb: z.number().positive({ error: "Give its memory in GB, such as 4." }).max(1024).optional(),
    processors: z.number().positive({ error: "Give its processors as a number, such as 2." }).max(256).optional(),
    longestRunHours: z.number().positive({ error: "Give its longest run in hours, such as 4." }).max(720, { error: "The longest run is at most 720 hours." }).optional(),
  })
  .superRefine((kind, ctx) => {
    for (const { as } of kind.secrets) if (Object.hasOwn(kind.env ?? {}, as)) ctx.addIssue({ code: "custom", path: ["env", as], message: `${as} is in its environment twice, as a secret and as a text. Take one of them out.` });
  });
export type TerminalProfile = z.infer<typeof terminalProfileSchema>;

export const terminalProfilesSchema = z
  .array(terminalProfileSchema)
  .max(64, { error: "That's more pods than sluis takes: keep at most 64." })
  .refine((profiles) => new Set(profiles.map((profile) => profile.name.toLowerCase())).size === profiles.length, { error: "Two pods have the same name. Give each its own." });

/**
 * The kinds as a sluis before 2026-12-19 wrote them, in settings.jsonc or in what I said yes to,
 * as they are now: a network of None is an empty list. A list such a kind still had from before
 * it was None goes, or it would reach that again without my say. Anything else is left as it is.
 */
export function kindsOfToday(written: unknown): unknown {
  if (!Array.isArray(written)) return written;
  return written.map((kind: unknown) => (kind !== null && typeof kind === "object" && (kind as { network?: unknown }).network === "none" ? { ...kind, network: "addresses", addresses: [] } : kind));
}

/** A terminal's network: the kind's, or the one its start chose. */
export type TerminalNetworkChoice = Pick<TerminalProfile, "network" | "addresses">;

/** Whether a network lets nothing through at all: the addresses listed, with none listed. */
export const reachesNothing = (choice: { network: TerminalNetworkKind; addresses?: readonly string[] | undefined }): boolean => choice.network === "addresses" && (choice.addresses ?? []).length === 0;

/** The names a network lists, each once, to be looked up before the cluster is asked. */
export function networkNames(choice: TerminalNetworkChoice): string[] {
  if (choice.network !== "addresses") return [];
  return [...new Set(choice.addresses.flatMap((text) => networkNameOf(text)?.name ?? []))];
}

/** A network as the cluster is asked for it at the start: its addresses and ranges, or nothing for an empty list. A name reaches nothing until it's looked up (`namesReach`). */
export function networkOf(choice: TerminalNetworkChoice): TerminalNetwork {
  if (reachesNothing(choice)) return { kind: "none" };
  if (choice.network === "internet") return { kind: "internet" };
  return { kind: "addresses", to: choice.addresses.flatMap((text) => networkAddressOf(text) ?? []) };
}

/** What a network's names reach once its container looked them up: each IPv4 address `found` has for a name, with the name's port. */
export function namesReach(choice: TerminalNetworkChoice, found: ReadonlyMap<string, readonly string[]>): NetworkAddress[] {
  if (choice.network !== "addresses") return [];
  return choice.addresses.flatMap((text) => {
    const named = networkNameOf(text);
    return (named ? (found.get(named.name) ?? []) : []).flatMap((one): NetworkAddress[] => {
      const address = networkAddressOf(one);
      return address && !one.includes("/") ? [{ ...address, ...(named?.port ? { port: named.port } : {}) }] : [];
    });
  });
}

/** A config file's text as a template writes it: JSON, two spaces in, and a line's end at the end. */
const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Claude Code's settings file (https://code.claude.com/docs/en/settings): telemetry, error
 * reporting and the rest of what isn't needed switched off through its `env`, the dark theme the
 * terminal has, and asking before it changes a file. Its MCP servers aren't in it: Claude Code
 * reads those from --mcp-config.
 */
const CLAUDE_CODE_SETTINGS: TerminalConfigFile = {
  path: "~/.claude/settings.json",
  text: jsonText({
    env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1" },
    theme: "dark",
    permissions: { defaultMode: "default" },
  }),
};

/**
 * Qwen Code's settings file (https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/):
 * usage statistics and telemetry off, the sign-in by an OpenAI-compatible key, and yolo: it asks
 * before nothing, a read outside /workspace such as /sluis/task.md included (2026-12-18: "can you
 * make it start in yolo mode? and it asks permissions to read all files inside the container").
 * The server it asks and its model are in the pod's environment (2026-12-19: "add these
 * environment settings"), which counts before this file's `env`: that has the key a server
 * without keys takes, and, as `server`, the address and the model only in the file Add a file
 * puts in another pod. Without an address Qwen Code sends its key to Alibaba's Model Studio. Its
 * MCP servers come from /sluis/mcp.json, which its command names as its system settings file. As
 * read in Qwen Code 0.30.6's own code: docs/notes/terminals.md.
 */
const qwenCodeSettings = (server: Readonly<Record<string, string>>): TerminalConfigFile => ({
  path: "~/.qwen/settings.json",
  text: jsonText({
    privacy: { usageStatisticsEnabled: false },
    telemetry: { enabled: false },
    security: { auth: { selectedType: "openai" } },
    env: { ...server, OPENAI_API_KEY: "none" },
    // Without it Qwen Code goes by the model's name: any Qwen is 262,144 tokens, whatever its server was started with (2026-12-19).
    model: { generationConfig: { contextWindowSize: variableReference("sluis.chatContext") } },
    tools: { approvalMode: "yolo" },
  }),
});

/** The server Qwen Code asks and its model: sluis's own chat model, by its variables (M38). */
const QWEN_CODE_SERVER = { OPENAI_BASE_URL: variableReference("sluis.chatAddress"), OPENAI_MODEL: variableReference("sluis.chatModel") };

/**
 * The image Qwen Code's package names as its own (`config.sandboxImageUri`), built by the Qwen
 * team from github.com/QwenLM/qwen-code for each release, for amd64 and arm64: Node 22 on Debian,
 * root, with git, ripgrep and what sluis runs in a container (docs/notes/terminals.md).
 */
const QWEN_CODE_IMAGE = "ghcr.io/qwenlm/qwen-code:0.30.6";

/**
 * Qwen Code's setup: the model it uses, since it always sends one, and without one sends
 * its own (2026-12-18: "can you make it start without the specific model name?"). Unless
 * `OPENAI_MODEL` is set, in its environment or in its settings' `env`, the setup asks the server
 * for its models and writes the first one's name into ~/.qwen/.env, which Qwen Code reads after
 * its environment and before its settings' `env`. Node is the image's; a failure ends the setup,
 * with what to change, so the program doesn't start without its model, nor without a server: it
 * would send its key to Alibaba's. No `'` in it: it goes to
 * `node -e` inside one.
 */
export const QWEN_CODE_MODEL_STEP = [
  "# The model: OPENAI_MODEL in the environment, or else the first one the server lists.",
  "node --input-type=module -e '",
  'import { appendFileSync, existsSync, readFileSync } from "node:fs";',
  "const home = process.env.HOME;",
  "const { env = {} } = existsSync(`${home}/.qwen/settings.json`) ? JSON.parse(readFileSync(`${home}/.qwen/settings.json`, \"utf8\")) : {};",
  "const server = (process.env.OPENAI_BASE_URL || env.OPENAI_BASE_URL || \"\").replace(/\\/+$/, \"\");",
  "const stop = (why) => { console.error(`${why} Its address is OPENAI_BASE_URL in the environment of its pod, in Settings, Terminals.`); process.exit(1); };",
  'if (!server) stop("Qwen Code has no model server.");',
  "if (!process.env.OPENAI_MODEL && !env.OPENAI_MODEL) {",
  "  const answer = await fetch(`${server}/models`, { headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY ?? \"\"}` } }).catch((error) => stop(`${server} did not answer (${error.cause?.code ?? error.cause?.message ?? error.message}).`));",
  "  if (!answer.ok) stop(`${server}/models answered ${answer.status}: check the address, and the key in the environment of its pod.`);",
  "  const model = (await answer.json()).data?.[0]?.id;",
  "  if (!model) stop(`${server} lists no models.`);",
  "  appendFileSync(`${home}/.qwen/.env`, `\\nOPENAI_MODEL=${model}\\n`);",
  "  console.log(`Qwen Code uses ${model}, the first model ${server} lists.`);",
  "}'",
].join("\n");

const QWEN_CODE = "Qwen Code";

/**
 * What Add a pod starts from, as text I change: a first kind is otherwise an image, a setup
 * and a command to know by heart. A harness's kind names the secret its program looks for; the
 * secret itself is saved under Secrets, and nothing goes in that isn't saved there. Its name
 * there is as the connections' are, what it's for and then what it is: `claude-code.token`. A
 * harness's settings are its own config file, with its telemetry off (2026-12-18).
 */
export const TERMINAL_PROFILE_TEMPLATES: readonly TerminalProfile[] = [
  { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] },
  {
    name: "Claude Code",
    image: "docker.io/library/node:22",
    setup: "npm install -g @anthropic-ai/claude-code",
    // --mcp-config takes several files, so the prompt goes after --, or it's read as a second one.
    command: `claude --mcp-config ${MCP_CONFIG_PATH} -- "Read /sluis/task.md and start on it"`,
    files: [CLAUDE_CODE_SETTINGS],
    secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" }],
    network: "internet",
    addresses: [],
  },
  {
    name: QWEN_CODE,
    // The Qwen team's own image, with Qwen Code in it: nothing to install at each start, so the
    // network is only for its model's server (2026-12-18: "Is it possible to load a container
    // which already has qwen-code preinstalled?"). A version's tag, changed here for another.
    image: QWEN_CODE_IMAGE,
    setup: QWEN_CODE_MODEL_STEP,
    // Its MCP servers from sluis's file, as its system settings, over its own file: -i, the prompt, and then on in the terminal.
    command: `QWEN_CODE_SYSTEM_SETTINGS_PATH=${MCP_CONFIG_PATH} qwen -i "Read /sluis/task.md and start on it"`,
    files: [qwenCodeSettings({})],
    env: QWEN_CODE_SERVER,
    secrets: [{ as: "OPENAI_API_KEY", secret: "chat.key" }],
    // Its model's server and nothing else, whichever the chat model's is (2026-12-19: "Can you make this default?").
    network: "addresses",
    addresses: [variableReference("sluis.chatServer")],
  },
];

/**
 * A template as Add a pod adds it on this sluis (M38). Qwen Code asks sluis's own chat model,
 * so its pod gets that one's key, by the name `ai.chat.key` gives it, and only when one is saved:
 * a pod that names a secret that isn't starts nothing. And it needs nothing but that server, which is the one address it lists. Only where no cluster I switched
 * on holds a terminal to its network (`unheld`) is it the internet: a list can't be chosen there.
 */
export function kindOfTemplate(template: TerminalProfile, here: { chatKey: string | undefined; unheld: boolean }): TerminalProfile {
  if (template.name !== QWEN_CODE) return template;
  return {
    ...template,
    secrets: here.chatKey ? [{ as: "OPENAI_API_KEY", secret: here.chatKey }] : [],
    ...(here.unheld ? { network: "internet" as const, addresses: [] } : {}),
  };
}

/** What Add a file starts from in a kind: each harness's own config file, as its template has it. */
export const CONFIG_FILE_TEMPLATES: readonly { label: string; file: TerminalConfigFile }[] = [
  { label: "Claude Code's settings", file: CLAUDE_CODE_SETTINGS },
  { label: "Qwen Code's settings", file: qwenCodeSettings(QWEN_CODE_SERVER) },
];

/** The secrets the kinds name, in their config files too, each kind's once, for Settings › Secrets: a name none has saved is listed there to add. */
export function secretsOfKinds(profiles: readonly TerminalProfile[]): SecretUser[] {
  return profiles.flatMap((profile) => [...new Set([...profile.secrets, ...secretsInFiles(profile.files)].map((one) => one.secret))].map((name) => ({ name, id: "terminals.pods", title: `Terminal: ${profile.name}` })));
}

/**
 * The most memory a terminal may use when its pod says nothing, in GB (2026-12-19). sluis sends
 * it with each start, so the page can say it. Until then the namespace's own 2 GB counted, and
 * the page said "No limit" while a coding agent of mine was ended at it.
 */
export const DEFAULT_MEMORY_GB = 4;
/** What all terminals in a namespace may use together, in GB, as Make it ready sets it: the quota counts what each may use, not what it does. Mine to change there. */
export const NAMESPACE_MEMORY_GB = 24;

/** A kind with nothing filled in but what has to be something. */
export const EMPTY_TERMINAL_PROFILE: TerminalProfile = { name: "New pod", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] };

/** A name for a new kind that none of the others has: "Shell", then "Shell 2". */
export function freeProfileName(wanted: string, taken: readonly string[]): string {
  const used = new Set(taken.map((name) => name.toLowerCase()));
  if (!used.has(wanted.toLowerCase())) return wanted;
  for (let number = 2; ; number++) if (!used.has(`${wanted} ${number}`.toLowerCase())) return `${wanted} ${number}`;
}

/** How long an ended terminal's container stays to start with, in hours: a day. */
export const DEFAULT_REMOVE_AFTER_HOURS = 24;
export const removeAfterHoursSchema = z
  .number({ error: "Give a number of hours, such as 24." })
  .min(0.1, { error: "An ended terminal stays at least six minutes (0.1), so its files can be fetched." })
  .max(720, { error: "An ended terminal stays at most 720 hours, which is 30 days." });

/**
 * A context I enabled: its name, and the cluster's address it had when I did. Both, since
 * kubectl's file is other programs' to change and it decides where copies of my files and my
 * secrets are sent: a name that points somewhere else since isn't used until I've said so again.
 */
export const enabledContextSchema = z
  .object({
    name: z.string().trim().min(1, { error: "Give the context's name, as kubectl's file has it." }).max(253),
    server: z.string().trim().min(1, { error: "Give the cluster's address, as kubectl's file has it." }).max(2048),
  })
  .strict();
export type EnabledContext = z.infer<typeof enabledContextSchema>;

/**
 * Whether terminals are on: a cluster is switched on for them. There's no other switch (decided
 * 2026-12-19, as for AI; until then `terminals.enabled` was one). A cluster is switched on by my
 * click alone, after a look that found it answering and its namespace made ready. One that's
 * silent later doesn't turn terminals off, as a model server that sleeps doesn't turn AI off.
 */
export const terminalsOn = (settings: { "terminals.clusters.contexts": readonly EnabledContext[] }): boolean => settings["terminals.clusters.contexts"].length > 0;

export const enabledContextsSchema = z
  .array(enabledContextSchema)
  .max(64, { error: "That's more clusters than sluis takes: enable at most 64." })
  .refine((contexts) => new Set(contexts.map((context) => context.name)).size === contexts.length, { error: "A context is listed twice. Keep one line for each name." });

/** The enabled contexts with one switched on, at the address it has now, or off. */
export function withContext(enabled: readonly EnabledContext[], context: EnabledContext, on: boolean): EnabledContext[] {
  const others = enabled.filter((one) => one.name !== context.name);
  return on ? [...others, context] : others;
}

/** How a context signs in. Never the sign-in itself. */
const SIGN_IN_KINDS = ["token", "certificate", "program", "password"] as const;
export type SignInKind = (typeof SIGN_IN_KINDS)[number];

const SIGN_IN_WORDS: Record<SignInKind, string> = { token: "a token", certificate: "a client certificate", program: "a program", password: "a password" };

/** "Signs in with a token and a client certificate." */
export function signInSentence(kinds: readonly SignInKind[]): string {
  if (kinds.length === 0) return "Has no sign-in in kubectl's file.";
  const words = kinds.map((kind) => SIGN_IN_WORDS[kind]);
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `Signs in with ${list}.`;
}

const LOCAL_IPV4 = [/^10\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^169\.254\./];
const LOCAL_IPV6 = /^(fe[89ab]|f[cd])[0-9a-f]{0,2}:/i;

/**
 * Whether a cluster's address may be on the local network, where macOS lets an app go only once
 * it's switched on under System Settings › Privacy & Security › Local Network; till then the
 * cluster just doesn't answer it (Minikube's, 2026-12-18). This machine's own address never is,
 * nor an address on the internet; a name may be either, so it may be.
 */
export function mayBeOnLocalNetwork(server: string): boolean {
  const parts = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)/i.exec(server.trim());
  if (!parts) return false;
  const host = parts[1]!.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host) || host === "0.0.0.0") return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return LOCAL_IPV4.some((range) => range.test(host));
  if (host.includes(":")) return LOCAL_IPV6.test(host);
  return true;
}

/**
 * What an enabled cluster said when sluis asked: it answers and its namespace is made ready;
 * it answers and the namespace isn't; it refused the sign-in or the question; or nothing came.
 */
const CLUSTER_STATES = ["ready", "notReady", "refused", "silent"] as const;
export type ClusterState = (typeof CLUSTER_STATES)[number];

/**
 * The most one terminal can use on a cluster, as far as sluis may read it (2026-12-19): its
 * memory in GB, by the namespace's quota or its largest machine, whichever is less, and its
 * processors, by its largest machine. Each is missing when the sign-in may not read it.
 */
const clusterLimitsSchema = z.object({ memoryGb: z.number().positive().optional(), processors: z.number().positive().optional() });
export type ClusterLimits = z.infer<typeof clusterLimitsSchema>;

/** What one look at a cluster says: its state, what went wrong in words when it isn't ready, and the most a terminal can use there when it is. */
export const clusterLookSchema = z.object({ state: z.enum(CLUSTER_STATES), said: z.string().optional(), limits: clusterLimitsSchema.optional() });
export type ClusterLook = z.infer<typeof clusterLookSchema>;

const day = z.iso.datetime({ offset: true });

/**
 * Whether a cluster holds a terminal to its network (2026-12-18): a container that may reach
 * nothing tried the cluster's own API, which no network of a kind allows. Found by the test sluis
 * starts on my click in Settings, and again by each terminal once it's up. `held` is missing when
 * the test couldn't tell, and `said` then says why. A cluster that accepts NetworkPolicies and
 * enforces none, such as Minikube without a network plugin, lets a terminal reach anything.
 */
export const clusterNetworkSchema = z.object({
  held: z.boolean().optional(),
  said: z.string().optional(),
  /** When, and by what: the test container or a terminal. */
  at: day,
  by: z.enum(["test", "terminal"]),
});
export type ClusterNetwork = z.infer<typeof clusterNetworkSchema>;

/** A context of kubectl's file, as its row on the settings page shows it. */
const clusterRowSchema = z.object({
  name: z.string(),
  /** The cluster and the user as kubectl's file names them, for the lines of kubectl that make a namespace ready. */
  cluster: z.string(),
  user: z.string(),
  server: z.string(),
  namespace: z.string(),
  /** The file it's from, as the setting writes it. */
  file: z.string(),
  signIn: z.array(z.enum(SIGN_IN_KINDS)),
  /** When its token says it runs out, and its client certificate. */
  tokenRunsOut: day.optional(),
  certificateRunsOut: day.optional(),
  /** Why it can't be enabled, in a sentence. */
  cant: z.string().optional(),
  enabled: z.boolean(),
  /** Enabled under this name at another address than it has now, so it isn't used. */
  moved: z.boolean(),
  /** Asked of an enabled one only: sluis calls no cluster I didn't enable. */
  state: z.enum(CLUSTER_STATES).optional(),
  /** What went wrong and what to do, when it isn't ready. */
  said: z.string().optional(),
  /** The most one terminal can use there, of one that's ready. */
  limits: clusterLimitsSchema.optional(),
  /** Whether it holds a terminal to its network, as its last test or terminal found: of an enabled one only. */
  network: clusterNetworkSchema.optional(),
});
export type ClusterRow = z.infer<typeof clusterRowSchema>;

/** Where a pod's slider ends when no cluster I switched on says: the memory Make it ready gives a namespace, and a common machine's processors. */
const LIMITS_WHEN_UNSAID = { memoryGb: NAMESPACE_MEMORY_GB, processors: 8 } as const;

export interface LimitScale {
  /** The last number on the slider, a whole number of steps. */
  most: number;
  step: number;
  /** The cluster the end is from, by its context's name. Missing when none said. */
  of?: string;
}

/**
 * The scale of a pod's Memory or Processors (2026-12-19: "a slider based on the kubernetes
 * limits"). A pod is for every cluster I switched on, so it ends at the most any of them lets a
 * terminal use. Halves up to 8, whole numbers above.
 */
export function limitScale(rows: readonly Pick<ClusterRow, "name" | "enabled" | "moved" | "limits">[], of: keyof ClusterLimits): LimitScale {
  const said = rows
    .filter((row) => row.enabled && !row.moved)
    .flatMap((row) => (row.limits?.[of] === undefined ? [] : [{ name: row.name, most: row.limits[of] }]))
    .sort((a, b) => b.most - a.most)[0];
  const most = said?.most ?? LIMITS_WHEN_UNSAID[of];
  const step = most > 8 ? 1 : 0.5;
  return { most: Math.max(step, Math.floor(most / step) * step), step, ...(said ? { of: said.name } : {}) };
}

/** What's said of the scale under the slider. `over`: the pod asks for more than any cluster gives, which a start may still try. */
export function limitScaleWords(scale: LimitScale, value: number | undefined, unit: string): { text: string; over: boolean } {
  const most = `${scale.most}${unit}`;
  if (!scale.of) return { text: `No cluster says how much it allows, so the slider ends at ${most}. Type a higher number if yours has more.`, over: false };
  const over = value !== undefined && value > scale.most;
  return { text: over ? `${scale.of} allows a terminal ${most} at most.` : `${scale.of} allows up to ${most}.`, over };
}

/** Why a list can't be chosen on a cluster that doesn't hold a terminal to its network. */
export const networkNotHeldWords = (context: string): string =>
  `${context} doesn't hold a terminal to its network, so a list would let it reach anything. The cluster needs a network plugin that enforces NetworkPolicies.`;

/**
 * What a network means on a cluster: what its choice says, but for the internet where nothing is
 * held to its network, which is then everything, the private ranges too (2026-12-19). `why` says
 * which cluster that is, to end the sentence.
 */
export const networkDescription = (kind: TerminalNetworkKind, network: Pick<ClusterNetwork, "held"> | undefined, why: string): string =>
  kind === "internet" && network?.held === false ? `It reaches everything, your own network too: ${why}.` : TERMINAL_NETWORK_WORDS[kind].description;

/** Whether a network can be chosen on a cluster: a list, an empty one too, only where it's held, or not known not to be. The internet always. */
export const networkChoosable = (kind: TerminalNetworkKind, network: Pick<ClusterNetwork, "held"> | undefined): boolean => kind === "internet" || network?.held !== false;

/** Settings › Terminals' clusters: kubectl's files with what's wrong with one, and their contexts. */
export const clustersViewSchema = z.object({
  files: z.array(z.object({ path: z.string(), problem: z.string().optional() })),
  separator: z.enum([":", ";"]),
  contexts: z.array(clusterRowSchema),
  namespace: z.string(),
  /** What makes the namespace ready, as YAML Kubernetes takes (packages/clusters/src/namespace-yaml.ts), to go inside the kubectl that applies it. */
  namespaceYaml: z.string(),
});
export type ClustersView = z.infer<typeof clustersViewSchema>;

/** Which shell the kubectl is written for: a Mac's and Linux's, or PowerShell, Windows' own. */
export type CommandShell = "posix" | "powershell";

/** A word as it goes to the shell: as it is when nothing in it means something there, else in single quotes. */
function shellWord(word: string, shell: CommandShell): string {
  if (/^[\w.:/=+-]+$/.test(word)) return word;
  return shell === "powershell" ? `'${word.replaceAll("'", "''")}'` : `'${word.replaceAll("'", `'\\''`)}'`;
}

/**
 * The kubectl that makes a context's cluster ready, with its own names in it. The first command
 * applies the namespace's YAML, written inside it (a here-document, or PowerShell's here-string)
 * rather than saved as a file first: kubectl has no command of its own for most of what's in it
 * (the admission policy, the limits, the network, a Role whose rules differ). The second adds the
 * context that points at the namespace. A context that points at it already needs only the
 * first, and is itself the one to switch on.
 */
export function makeReadyCommands(row: Pick<ClusterRow, "name" | "cluster" | "user" | "namespace">, yaml: string, shell: CommandShell): { context: string; commands: string[] } {
  const word = (value: string) => shellWord(value, shell);
  const text = yaml.endsWith("\n") ? yaml : `${yaml}\n`;
  const apply = `kubectl --context ${word(row.name)} apply -f -`;
  const first = shell === "powershell" ? `@'\n${text}'@ | ${apply}` : `${apply} <<'EOF'\n${text}EOF`;
  if (row.namespace === TERMINALS_NAMESPACE) return { context: row.name, commands: [first] };
  const context = `${TERMINALS_NAMESPACE}-${row.name}`;
  return {
    context,
    commands: [first, `kubectl config set-context ${word(context)} --cluster=${word(row.cluster)} --user=${word(row.user)} --namespace=${TERMINALS_NAMESPACE}`],
  };
}
