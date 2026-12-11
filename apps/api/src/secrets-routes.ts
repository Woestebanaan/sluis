/**
 * Settings › Secrets (PLAN.md milestone 28): the tokens and keys sluis keeps, each under a name
 * that a setting names as `${secret:name}` (core's secrets.ts). GET /api/secrets lists them:
 * every saved one, and every name a setting uses that has nothing saved yet. PUT
 * /api/secrets/:name saves one, for reading or for changing; DELETE /api/secrets/:name takes it
 * away.
 *
 * A value goes in and never comes out: every answer is the list, which says only that one is
 * saved, what it's for, when, and which settings use it (CLAUDE.md, hard rule 7). One saved for
 * changing is sealed with the key the background jobs are never handed (hard rule 2), and a
 * save is refused when a setting that names the secret needs the other use. Saving a secret
 * changes nothing in Jira or Azure DevOps. The internal port has none of these routes: the
 * agent can't see, save or remove a secret.
 */
import { effectsOf, resolveSettings, secretInputSchema, secretNameSchema, secretsUsed, secretsView, SETTINGS, useMismatch, type SecretsView, type SecretUsage } from "@planner/core";
import { listSecrets, notifyEvent, removeNamedSecret, safeErrorText, saveNamedSecret, SettingsError, type Db, type SettingsKeys } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { jsonBody } from "./input";
import type { SettingsChange } from "./settings-routes";

export interface SecretRouteDeps {
  db: Db;
  /** What this api can seal with. Without a key, a secret of its use can't be saved, and the page says so. */
  keys: SettingsKeys;
  /**
   * Which secret each setting names. Left out, it's what the list of settings names to start
   * with: settings.json isn't followed by the app yet (PLAN.md M28, "the api on the store").
   */
  uses?: () => SecretUsage[];
  /** Runs after a secret that settings use is saved or removed, as after a change of those settings. A failure here doesn't undo the save. */
  changed?: (what: SettingsChange) => Promise<void>;
  now?: () => Date;
}

const FOLLOWED: readonly string[] = ["connections", "ai", "mapping"] satisfies SettingsChange[];

export function registerSecretRoutes(app: Hono, deps: SecretRouteDeps): void {
  const { db, keys } = deps;
  const now = deps.now ?? (() => new Date());
  const uses = deps.uses ?? (() => secretsUsed(SETTINGS, resolveSettings(SETTINGS, {}).values));
  const view = async (): Promise<SecretsView> => ({
    canSave: { read: keys.settings !== undefined, write: keys.write !== undefined },
    secrets: secretsView(await listSecrets(db), uses()),
  });

  /** A name from the address, or the answer that refuses it. The name is never repeated: someone may have pasted the token there. */
  const nameOf = (c: Context): { name: string } | { response: Response } => {
    const name = secretNameSchema.safeParse(c.req.param("name"));
    return name.success ? { name: name.data } : { response: c.json({ error: name.error.issues[0]?.message ?? "That isn't a name for a secret." }, 400) };
  };

  /** Whatever uses the secret follows its change, and every open window hears of it. Answers with the new list. */
  const followed = async (c: Context, name: string): Promise<Response> => {
    const effects = effectsOf(SETTINGS, uses().filter((usage) => usage.name === name).map((usage) => usage.id));
    for (const effect of effects.filter((one): one is SettingsChange => FOLLOWED.includes(one))) {
      await deps.changed?.(effect).catch((error: unknown) => log.warn(`A secret changed, but not everything follows yet: ${safeErrorText(error)}`));
    }
    await notifyEvent(db, { type: "settings.changed" }).catch((error: unknown) => log.warn(`Couldn't announce the new settings: ${safeErrorText(error)}`));
    return c.json(await view());
  };

  app.get("/api/secrets", async (c) => c.json(await view()));

  app.put("/api/secrets/:name", async (c) => {
    const named = nameOf(c);
    if ("response" in named) return named.response;
    const body = await jsonBody(c, secretInputSchema, "secret");
    if ("response" in body) return body.response;
    const { name } = named;
    const wrong = uses().find((usage) => usage.name === name && usage.use !== body.value.use);
    if (wrong) return c.json({ error: `${useMismatch(name, body.value.use, wrong)} Nothing was saved.` }, 409);
    try {
      await saveNamedSecret(db, keys, { name, ...body.value }, now());
    } catch (error) {
      if (error instanceof SettingsError) return c.json({ error: error.message }, 409);
      throw error;
    }
    return followed(c, name);
  });

  app.delete("/api/secrets/:name", async (c) => {
    const named = nameOf(c);
    if ("response" in named) return named.response;
    if (!(await removeNamedSecret(db, named.name, now()))) return c.json({ error: `There's no secret ${named.name} to remove. Settings, under Secrets, lists the ones that are saved.` }, 404);
    return followed(c, named.name);
  });
}
