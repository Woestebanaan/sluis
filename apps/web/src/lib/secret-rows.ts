/**
 * What the Settings page says of a secret besides its name (PLAN.md milestone 28): how long
 * until the day it runs out, and which secrets want looking at, which is the mark on Secrets in
 * the page's menu. Pure: the page's own clock is handed in.
 */
import { connectedTools, SOURCE_LABELS, tokenSecretOf, type SecretView, type SettingsValues, type Source } from "@planner/core";

const DAY_MS = 24 * 60 * 60 * 1000;
/** From how many days before its day a secret is said to run out soon: as the banner's and the daily check's (core's expiringTokens). */
const SOON_DAYS = 14;

/** Whole days until a day such as 2027-03-01, which is good through that day: 0 on the day itself, less than 0 after. Nothing for what isn't a day. */
export function daysLeft(day: string, now: Date): number | undefined {
  const expires = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isNaN(expires)) return undefined;
  return Math.ceil((expires - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY_MS);
}

/** How near a secret's day is, in a few words, once it's near: "in 9 days", "tomorrow", "today", "3 days ago". Nothing while it's far off. */
export function soonWords(day: string | null, now: Date): string | undefined {
  const left = day ? daysLeft(day, now) : undefined;
  if (left === undefined || left > SOON_DAYS) return undefined;
  if (left > 1) return `in ${left} days`;
  if (left === 1) return "tomorrow";
  if (left === 0) return "today";
  return left === -1 ? "yesterday" : `${-left} days ago`;
}

/** A secret that wants looking at: why, and what it's about. */
export interface SecretToMind {
  name: string;
  about: "missing" | "problem" | "day";
  why: string;
}

const TOOLS: readonly { tool: Source; connection: "jira" | "azureDevOps" | "github" }[] = [
  { tool: "azure-devops", connection: "azureDevOps" },
  { tool: "github", connection: "github" },
  { tool: "jira", connection: "jira" },
];

/**
 * The secrets that want looking at, each once with why: a connected tool's read token that isn't
 * saved (nothing is read without it), a secret that's wrong for a setting that names it, and
 * one whose day is near or past. A write token that isn't saved is a choice, not a fault: the
 * tool is then only read. `about` says which of the three it is: the day is in the secret's own
 * row already, so only the menu's mark needs its words.
 */
export function secretsToMind(values: SettingsValues, secrets: readonly SecretView[], now: Date): SecretToMind[] {
  const found = new Map<string, SecretToMind>();
  const note = (name: string, about: SecretToMind["about"], why: string) => {
    if (!found.has(name)) found.set(name, { name, about, why });
  };
  const connected = connectedTools(values);
  for (const { tool, connection } of TOOLS) {
    const name = connected[connection] ? tokenSecretOf(values, tool, "read")?.name : undefined;
    if (name && !secrets.some((secret) => secret.name === name && secret.saved)) note(name, "missing", `${name} isn't saved, so nothing is read from ${SOURCE_LABELS[tool]}.`);
  }
  for (const secret of secrets) {
    if (secret.problem) note(secret.name, "problem", secret.problem);
    const soon = secret.saved ? soonWords(secret.expiresAt, now) : undefined;
    const left = secret.expiresAt ? daysLeft(secret.expiresAt, now) : undefined;
    if (soon && left !== undefined) note(secret.name, "day", left < 0 ? `${secret.name} ran out ${soon}.` : `${secret.name} runs out ${soon}.`);
  }
  return [...found.values()];
}
