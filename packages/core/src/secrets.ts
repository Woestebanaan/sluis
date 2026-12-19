/**
 * Secrets by name (PLAN.md milestone 28): every token and key sluis keeps is a secret with a
 * name, saved on Settings › Secrets, sealed in the database and never shown again (CLAUDE.md,
 * hard rule 7). A setting that needs one says which by its name, the way VS Code's settings
 * name a variable: `"connections.jira.readToken": "${secret:jira.read}"`. So settings.jsonc can say which
 * token goes where without ever holding one.
 *
 * A secret is for one of two uses, chosen when it's saved. "read": the sync and the models may
 * open it. "write": only an Apply I start may, since it's sealed with the key the background
 * jobs are never handed (hard rule 2). A setting takes only a secret of the use it needs.
 *
 * A text that isn't secret is a variable, named as `${variable:name}` (variables.ts, M38).
 *
 * A token runs out on a day, and that day is the secret's own: Secrets shows and sets it, and
 * the banner and the daily check warn about the tokens the connections name (settings-values.ts).
 */
import { z } from "zod";
import type { SettingsKeyName } from "./settings";

const NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";

export const secretNameSchema = z
  .string()
  .trim()
  .regex(new RegExp(`^${NAME}$`), { error: "A secret's name is letters, digits, dots, dashes and underscores, at most 64, such as jira.read." });

const secretUseSchema = z.enum(["read", "write"]);
export type SecretUse = z.infer<typeof secretUseSchema>;

/** What each use means, for the page. */
export const SECRET_USE_WORDS: Record<SecretUse, { label: string; description: string }> = {
  read: { label: "Reading", description: "The sync and the models may use it." },
  write: { label: "Changing", description: "Only a change you make yourself uses it. The background jobs can't open it." },
};

/** Which of the data folder's two keys seals a secret of this use. */
export const keyOfUse = (use: SecretUse): SettingsKeyName => (use === "write" ? "write" : "settings");
export const useOfKey = (key: string): SecretUse => (key === "write" ? "write" : "read");

const REFERENCE = new RegExp(`^\\$\\{secret:(${NAME})\\}$`);

/** How a setting names a secret: `${secret:jira.read}`. */
export const secretReference = (name: string): string => `\${secret:${name}}`;

/** The secret a reference names. Nothing for a text that isn't one. */
export const secretNameOf = (reference: unknown): string | undefined => (typeof reference === "string" ? REFERENCE.exec(reference)?.[1] : undefined);

/** A setting's value that names a secret. The whole value is the reference, and nothing else is taken: never the token itself. */
export const secretReferenceSchema = z
  .string()
  .trim()
  .regex(REFERENCE, { error: "Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file." });

/**
 * An id that reads like a token, a key or a password. A setting with one takes only a secret's
 * name (`secret` in the list); any other such line in settings.jsonc is refused, and so is a
 * variable by such a name.
 */
export const looksSecret = (id: string): boolean => /token|secret|passw|credential|api[-_.]?key|\.key$/i.test(id) || /[a-z]Key$/.test(id);

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** The day a secret runs out, such as 2027-03-01. Empty or left out: I didn't say. */
const secretDaySchema = z.preprocess(
  (value) => (value === "" || value === undefined ? null : value),
  z.iso.date({ error: "Give the day it runs out as 2027-03-01, or leave it empty." }).nullable(),
);

/** What the page sends to save a secret: its value, which goes in and never comes back, what it's for, and the day it runs out when I know it. */
export const secretInputSchema = z.strictObject({
  value: z.string().trim().min(1, { error: "A secret can't be empty." }),
  use: secretUseSchema,
  expiresAt: secretDaySchema,
});
export type SecretInput = z.input<typeof secretInputSchema>;

/** What the page sends to change only the day a saved secret runs out. */
export const secretDayInputSchema = z.strictObject({ expiresAt: secretDaySchema });
export type SecretDayInput = z.input<typeof secretDayInputSchema>;

/** A secret as the page shows it. Never its value: only that there is one. */
const secretViewSchema = z.object({
  name: z.string(),
  use: secretUseSchema,
  /** False for a name a setting uses that has nothing saved under it yet. */
  saved: z.boolean(),
  /** When it was saved last. */
  savedAt: z.string().nullable(),
  /** The day it runs out, as I gave it. Null: I gave none. */
  expiresAt: z.string().nullable().default(null),
  /** The settings and the kinds of terminal that name it, by the setting's id, each with its title. */
  usedBy: z.array(z.object({ id: z.string(), title: z.string() })),
  /** What's wrong between it and a setting that names it, with what to do. */
  problem: z.string().optional(),
});
export type SecretView = z.infer<typeof secretViewSchema>;

export const secretsViewSchema = z.object({
  /** Whether this sluis can seal a secret of each use: not without the key for it. */
  canSave: z.object({ read: z.boolean(), write: z.boolean() }),
  secrets: z.array(secretViewSchema),
});
export type SecretsView = z.infer<typeof secretsViewSchema>;

/** A secret that's saved, as the database lists it. */
export interface SavedSecret {
  name: string;
  use: SecretUse;
  savedAt: string;
  /** The day it runs out, such as 2027-03-01. Null: I gave none. */
  expiresAt: string | null;
}

/** A setting that names a secret, and the use it needs of it. */
export interface SecretUsage {
  name: string;
  id: string;
  title: string;
  use: SecretUse;
}

/** What names a secret and takes it of either use: a kind of terminal (terminals.ts). Listed by it, and never a reason to refuse one. */
export interface SecretUser {
  name: string;
  /** The setting it's part of, as a way back to it. */
  id: string;
  title: string;
}

/** Why a secret of one use can't serve a setting that needs the other. */
export function useMismatch(name: string, saved: SecretUse, usage: Pick<SecretUsage, "title" | "use">): string {
  return usage.use === "write"
    ? `${usage.title} needs a secret saved for changing, and ${name} is saved for ${SECRET_USE_WORDS[saved].label.toLowerCase()}, which the background jobs can open. Save it again for changing, or give it another secret.`
    : `${usage.title} needs a secret saved for reading, and ${name} is saved for changing, which only a change you make yourself can open. Save it again for reading, or give it another secret.`;
}

/**
 * The page's list: every saved secret, and every name a setting or a kind of terminal uses that
 * isn't saved yet, so what's missing shows where it's added. The ones in use come first, in the
 * settings' order, then the kinds'. A kind takes a secret of either use, so it only says it uses one.
 */
export function secretsView(saved: readonly SavedSecret[], usages: readonly SecretUsage[], users: readonly SecretUser[] = []): SecretView[] {
  const byName = new Map(saved.map((secret) => [secret.name, secret]));
  const names = [...new Set([...usages.map((usage) => usage.name), ...users.map((user) => user.name), ...saved.map((secret) => secret.name)])];
  return names.map((name) => {
    const secret = byName.get(name);
    const mine = usages.filter((usage) => usage.name === name);
    const also = users.filter((user) => user.name === name);
    // Not saved: it's for what the first setting that names it needs, and for reading when only a kind does.
    const use = secret?.use ?? mine[0]?.use ?? "read";
    const wrong = secret ? mine.find((usage) => usage.use !== secret.use) : undefined;
    const both = !secret && mine.some((usage) => usage.use !== use);
    return {
      name,
      use,
      saved: secret !== undefined,
      savedAt: secret?.savedAt ?? null,
      expiresAt: secret?.expiresAt ?? null,
      usedBy: [...mine, ...also].map(({ id, title }) => ({ id, title })),
      ...(wrong && secret
        ? { problem: useMismatch(name, secret.use, wrong) }
        : both
          ? { problem: `${name} is named by a setting that reads and by one that changes. A secret is for one of the two: give each its own.` }
          : {}),
    };
  });
}
