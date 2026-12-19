/**
 * Variables by name (PLAN.md M38): texts that aren't secret, which a setting names as
 * `${variable:name}` the way it names a secret as `${secret:name}`. The value shows on Settings ›
 * Variables, and what's filled in shows beside the setting. Two kinds of them:
 *
 * - sluis's own (`SYSTEM_VARIABLES`), under `machine.` and `sluis.`: what differs from one
 *   computer to the next, such as this machine's address as a terminal's container reaches it, so
 *   one settings.jsonc, and a kind of terminal as it comes, works on any of them. sluis reads
 *   them from the machine and the chat model's settings, and they follow when those change.
 * - mine, in variables.jsonc in the data folder: a name and a text.
 *
 * A reference is filled in before its setting's value is checked, anywhere in a text: in a
 * kind's config file, an address, a list. The file and the page keep it as it's written
 * (`asWritten`), so saving another part of a kind never writes a variable's value in its place.
 * One that has no value stays as it's written, and what would use it says so and doesn't start.
 *
 * A variable is plain text in a file, so it never holds a token or a key (CLAUDE.md, hard rule
 * 7): a name that reads like one's is refused, and so is a value that names a secret, or another
 * variable.
 *
 * Pure: the store reads the file and the machine (packages/settings).
 */
import { z } from "zod";
import { CONTEXT_WHEN_UNSAID } from "./model-context";
import { looksSecret } from "./secrets";

// ---------------------------------------------------------------------------
// Naming one
// ---------------------------------------------------------------------------

const NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
const IN_TEXT = new RegExp(`\\$\\{variable:(${NAME})\\}`, "g");

/** How a setting names a variable: `${variable:machine.address}`. */
export const variableReference = (name: string): string => `\${variable:${name}}`;

/** Every text inside a value, with the value's own when it's one: an object's keys are names, not texts. */
function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(textsIn);
  return [];
}

/** The variables a value names, anywhere in it, each once and in their order. */
export const variablesNamedIn = (value: unknown): string[] => [...new Set(textsIn(value).flatMap((text) => [...text.matchAll(IN_TEXT)].map((match) => match[1]!)))];

/** `${variable:` that isn't a whole reference: a mistyped name, or one left open. A shell's own `${variable:-text}`, in a kind's setup, is none. */
export const brokenVariableReference = (value: unknown): boolean => textsIn(value).some((text) => /\$\{variable:(?![-=+?])/.test(text.replaceAll(IN_TEXT, "")));

export type Variables = Readonly<Record<string, string>>;

const fill = (text: string, values: Variables, as: (value: string) => string = (value) => value): string =>
  text.replaceAll(IN_TEXT, (written, name: string) => (Object.hasOwn(values, name) ? as(values[name]!) : written));

/** A text as it stands between the quotes of a JSON string: a folder of Windows has backslashes. */
export const inJson = (value: string): string => JSON.stringify(value).slice(1, -1);

/**
 * In a JSON text, a variable that's a number and has quotes to itself, written as the number: the
 * file has to be JSON as I write it too, where a reference can only stand in a text, and a
 * program that wants a number doesn't take "131072". Not a key, which JSON has in quotes.
 */
const fillNumbers = (text: string, values: Variables): string =>
  text.replaceAll(/(?<!\\)"\$\{variable:([\w.-]+)\}"(?!\s*:)/g, (written, name: string) => (NUMBER_VARIABLES.has(name) && Object.hasOwn(values, name) ? values[name]! : written));

/** A kind's config file: a path with its text. */
const isConfigFile = (value: object): value is { path: string; text: string } => typeof (value as { path?: unknown }).path === "string" && typeof (value as { text?: unknown }).text === "string";

/**
 * A value with every variable it names filled in, where `values` has one; the others stay as
 * they're written. In a config file that's JSON a value is written as JSON has it, since a
 * reference there stands inside a text; one of sluis's own that's a number, alone between its
 * quotes, becomes the number (`fillNumbers`).
 */
export function fillVariables<T>(value: T, values: Variables): T;
export function fillVariables(value: unknown, values: Variables): unknown {
  if (typeof value === "string") return fill(value, values);
  if (Array.isArray(value)) return value.map((one) => fillVariables(one as unknown, values));
  if (value === null || typeof value !== "object") return value;
  if (isConfigFile(value) && /\.json$/i.test(value.path)) return { ...value, path: fill(value.path, values), text: fill(fillNumbers(value.text, values), values, inJson) };
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fillVariables(one as unknown, values)]));
}

/**
 * A checked value with the references it was made from put back: `written` as the file has it,
 * and `used` the same value filled in, checked and tidied, with what the check adds. So the page
 * has a whole value to change, and what it saves still names its variables.
 */
export function asWritten(written: unknown, used: unknown): unknown {
  if (typeof written === "string") return variablesNamedIn(written).length > 0 ? written : used;
  if (Array.isArray(written)) {
    if (!Array.isArray(used)) return variablesNamedIn(written).length > 0 ? written : used;
    // A list the check made shorter or longer has no place to put each one back to: it stays as it's written.
    if (written.length !== used.length) return variablesNamedIn(written).length > 0 ? written : used;
    return written.map((one, index) => asWritten(one, used[index]));
  }
  if (written !== null && typeof written === "object" && used !== null && typeof used === "object" && !Array.isArray(used)) {
    return Object.fromEntries(Object.entries(used).map(([key, one]) => [key, Object.hasOwn(written, key) ? asWritten((written as Record<string, unknown>)[key], one) : one]));
  }
  return used;
}

// ---------------------------------------------------------------------------
// sluis's own
// ---------------------------------------------------------------------------

/** What the store reads of the machine. Each always has a value, so a setting that names one never loses it while the network is away. */
export interface MachineFacts {
  /** Its address on the network it's on; 127.0.0.1 while it's on none. */
  address: string;
  /** Its address as a container on the cluster reaches it: the same, unless the cluster is on a network of its own with this machine, as Minikube's is. */
  clusterAddress: string;
  name: string;
  user: string;
  home: string;
  system: "macos" | "windows" | "linux";
}

/** sluis's own variables, in the page's order, each with what it is. */
export const SYSTEM_VARIABLES = {
  "machine.clusterAddress": "This machine's address, as a terminal's container reaches it. For a server you run here.",
  "machine.address": "This machine's address on your network.",
  "machine.name": "This machine's name.",
  "machine.user": "Your user name on this machine.",
  "machine.home": "Your home folder.",
  "machine.system": "macos, windows or linux.",
  "sluis.chatAddress": "Your chat model's address, as a terminal's container reaches it.",
  "sluis.chatServer": "The same as a host and a port, for a kind's network.",
  "sluis.chatModel": "Your chat model's name.",
  "sluis.chatContext": `How many tokens your chat model's context holds, as its server last said; ${CONTEXT_WHEN_UNSAID} until it has. A number in a .json file.`,
} as const;
type SystemVariable = keyof typeof SYSTEM_VARIABLES;
const isSystemVariable = (name: string): name is SystemVariable => Object.hasOwn(SYSTEM_VARIABLES, name);

/** Those that are a number, which a JSON config file gets as one. */
const NUMBER_VARIABLES: ReadonlySet<string> = new Set<SystemVariable>(["sluis.chatContext"]);

/** What sluis's own names start with. A name of mine never does, so one added later takes none of mine. */
const OWN_PREFIXES = ["machine.", "sluis."] as const;

export const machineVariables = (facts: MachineFacts): Variables => ({
  "machine.clusterAddress": facts.clusterAddress,
  "machine.address": facts.address,
  "machine.name": facts.name,
  "machine.user": facts.user,
  "machine.home": facts.home,
  "machine.system": facts.system,
});

/** Whether an address is this machine's own: a program in a container that reaches it then uses what runs here. */
export function isThisMachine(url: string): boolean {
  const host = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(url)?.[1]?.toLowerCase();
  if (!host) return false;
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/** An address's host, with the port it's reached at. */
function serverOf(address: string): string | undefined {
  const [, scheme = "", host, port] = /^(https?):\/\/([^\s/:?#[\]]+)(?::(\d+))?/i.exec(address) ?? [];
  return host === undefined ? undefined : `${host}:${port ?? (scheme.toLowerCase() === "https" ? "443" : "80")}`;
}

/**
 * The chat model's, from the settings in use: its address with this machine's own name for
 * itself (localhost) changed to the one a container reaches it at, that address's host and port,
 * its name, and its context as its server said it. None while it isn't set; a context its server
 * hasn't said is the one sluis's own agent counts with then, so a kind that names it always starts.
 */
export function chatVariables(chat: { address?: string | undefined; model?: string | undefined; context?: number | undefined }, facts: Pick<MachineFacts, "clusterAddress">): Variables {
  const { address: set, model } = chat;
  const address = set && isThisMachine(set) ? set.replace(/^(https?:\/\/)(\[[^\]]+\]|[^/:?#]+)/i, `$1${facts.clusterAddress}`) : set;
  const server = address ? serverOf(address) : undefined;
  return {
    ...(address ? { "sluis.chatAddress": address } : {}),
    ...(server ? { "sluis.chatServer": server } : {}),
    ...(model ? { "sluis.chatModel": model, "sluis.chatContext": String(chat.context ?? CONTEXT_WHEN_UNSAID) } : {}),
  };
}

/** Why a variable has no value, and what to do. */
function noVariableWords(name: string): string {
  if (name.startsWith("sluis.chat") && isSystemVariable(name)) return `${variableReference(name)} has no value yet: choose a chat model in Settings, under AI.`;
  return `There's no variable ${name}. Add it in Settings, under Variables, or check its spelling.`;
}

/** What's said of a value that names variables without one. Nothing when each has one. */
export function variablesMissing(value: unknown): string | undefined {
  const names = variablesNamedIn(value);
  return names.length > 0 ? names.map(noVariableWords).join(" ") : undefined;
}

// ---------------------------------------------------------------------------
// Mine: variables.jsonc
// ---------------------------------------------------------------------------

export const VARIABLES_FILE = "variables.jsonc";
export const VARIABLES_SCHEMA_FILE = "variables.schema.json";

/** Why a text is no name for a variable of mine, or nothing when it is. */
export function variableNameProblem(name: string): string | undefined {
  if (!new RegExp(`^${NAME}$`).test(name)) return "A variable's name is letters, digits, dots, dashes and underscores, at most 64, such as model.host.";
  if (OWN_PREFIXES.some((prefix) => name.toLowerCase().startsWith(prefix))) return `Names that start with ${OWN_PREFIXES.join(" or ")} are sluis's own. Give it another name.`;
  if (looksSecret(name)) return `${name} reads like a token or a key, and a variable is plain text that shows. Save it in Settings, under Secrets, or give it another name.`;
  return undefined;
}

const LONGEST = 4000;

/** Why a text is no value for a variable, or nothing when it is. Never the text itself: it may be a token pasted in the wrong place. */
export function variableValueProblem(value: string): string | undefined {
  if (value.trim() === "") return "A variable can't be empty.";
  if (value.length > LONGEST) return `A variable holds at most ${LONGEST.toLocaleString("en-US")} characters.`;
  if (value.includes("${")) return "A variable is plain text: it can't name a secret or another variable.";
  return undefined;
}

export interface VariablesProblem {
  /** The name as the file has it. None when it's about the file as a whole. */
  name?: string;
  line?: number;
  message: string;
}

/** The file's lines as variables: the ones that pass, and what's wrong with the others, which aren't used. A number counts as its text. */
export function readVariables(lines: Readonly<Record<string, unknown>>): { variables: Record<string, string>; problems: VariablesProblem[] } {
  const variables: Record<string, string> = {};
  const problems: VariablesProblem[] = [];
  for (const [name, raw] of Object.entries(lines)) {
    if (name === "$schema") continue;
    const value = typeof raw === "number" ? String(raw) : raw;
    const problem = variableNameProblem(name) ?? (typeof value === "string" ? variableValueProblem(value) : "Its value has to be a text, in double quotes.");
    if (problem) problems.push({ name, message: `${name}: ${problem} Until that's fixed, it isn't used.` });
    else variables[name] = (value as string).trim();
  }
  return { variables, problems };
}

/** A new file: what it is, and an example that waits as a comment. */
export const NEW_VARIABLES_FILE = `// Your own variables, as JSON with comments: a name and a text each. A setting names one as
// "\${variable:name}", in settings.jsonc or in sluis, and sluis fills it in. sluis's own, such as
// \${variable:machine.address}, are listed in Settings, under Variables, and aren't in this file.
// sluis follows this file while it runs.
//
// They're plain text. A token or a key is a secret: save it in sluis, under Secrets.
{
  "$schema": "./${VARIABLES_SCHEMA_FILE}",
  // "model.host": "models.example.com",
}
`;

/** variables.jsonc's JSON Schema, for an editor (docs/variables.schema.json is the same). */
export function variablesJsonSchema(): Record<string, unknown> {
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    title: "sluis variables",
    description: "Your own variables: a name and a text each, which a setting names as ${variable:name}. Plain text: a token or a key is saved in sluis, under Secrets.",
    type: "object",
    allowComments: true,
    allowTrailingCommas: true,
    properties: { $schema: { type: "string", description: "Where this file's schema is. sluis writes ./variables.schema.json beside the file." } },
    propertyNames: { pattern: `^(\\$schema|(?!(${OWN_PREFIXES.map((prefix) => prefix.replace(".", "\\.")).join("|")}))${NAME})$` },
    additionalProperties: { type: ["string", "number"], minLength: 1, maxLength: LONGEST },
  };
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** What names a variable: a setting, or a kind of terminal in one, with the setting's id as the way back to it. */
const variableUserSchema = z.object({ id: z.string(), title: z.string() });
export type VariableUser = z.infer<typeof variableUserSchema>;

const variableViewSchema = z.object({
  name: z.string(),
  /** Its value now. Null: it has none, as for one a setting names that isn't there. */
  value: z.string().nullable(),
  /** sluis's own: it can't be changed. */
  system: z.boolean(),
  /** What one of sluis's own is. */
  description: z.string().optional(),
  usedBy: z.array(variableUserSchema),
});
export type VariableView = z.infer<typeof variableViewSchema>;

export const variablesViewSchema = z.object({
  variables: z.array(variableViewSchema),
  /** What's wrong in the file, each with its line when it has one. */
  problems: z.array(z.object({ name: z.string().optional(), line: z.number().optional(), message: z.string() })),
});
export type VariablesView = z.infer<typeof variablesViewSchema>;

/** What PUT /api/variables/:name takes. */
export const variableInputSchema = z.strictObject({ value: z.string().trim() });

/** What names each variable, in the settings as they're written: a kind of terminal by its own name, anything else by its setting's title. */
export function variableUsers(written: Readonly<Record<string, unknown>>, titleOf: (id: string) => string): (VariableUser & { name: string })[] {
  return Object.entries(written).flatMap(([id, value]) => {
    if (id !== "terminals.kinds" || !Array.isArray(value)) return variablesNamedIn(value).map((name) => ({ name, id, title: titleOf(id) }));
    return value.flatMap((kind: unknown) => variablesNamedIn(kind).map((name) => ({ name, id, title: `Terminal: ${String((kind as { name?: unknown } | null)?.name ?? "a kind")}` })));
  });
}

/**
 * The page's list: mine, with those a setting names that aren't there, so what's missing is
 * added where it shows; then sluis's own, in their own order.
 */
export function variablesView(mine: Variables, system: Variables, users: readonly (VariableUser & { name: string })[]): VariableView[] {
  // A setting whose line waits for my yes can name one in what it says and in what counts until then: it's one user.
  const usedBy = (name: string): VariableUser[] => [...new Map(users.filter((user) => user.name === name).map(({ id, title }) => [`${id} ${title}`, { id, title }])).values()];
  const missing = [...new Set(users.map((user) => user.name))].filter((name) => !Object.hasOwn(mine, name) && !isSystemVariable(name));
  return [
    ...missing.map((name) => ({ name, value: null, system: false, usedBy: usedBy(name) })),
    ...Object.entries(mine).map(([name, value]) => ({ name, value, system: false, usedBy: usedBy(name) })),
    ...(Object.entries(SYSTEM_VARIABLES) as [SystemVariable, string][]).map(([name, description]) => ({ name, value: system[name] ?? null, system: true, description, usedBy: usedBy(name) })),
  ];
}
