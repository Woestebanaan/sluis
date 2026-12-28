/**
 * Settings › Secrets (PLAN.md milestone 28): the tokens and keys sluis keeps, each under a name
 * that a setting names as `${secret:name}` (core's secrets.ts). GET /api/secrets lists them:
 * every saved one, and every name a setting or a kind of terminal uses that has nothing saved
 * yet. A kind takes a secret of either use, so it never refuses a save. PUT
 * /api/secrets/:name saves one, for reading or for changing, with the day it runs out when I
 * know it; PUT /api/secrets/:name/expires changes only that day; DELETE /api/secrets/:name
 * takes the secret away. Which setting names which secret is read from settings.jsonc's values.
 *
 * A value goes in and never comes out: every answer is the list, which says only that one is
 * saved, what it's for, when, and which settings use it (CLAUDE.md, hard rule 7). One saved for
 * changing is sealed with the key the background jobs are never handed (hard rule 2), and a
 * save is refused when a setting that names the secret needs the other use. Saving a secret
 * changes nothing in Jira or Azure DevOps. The internal port has none of these routes: the
 * agent can't see, save or remove a secret.
 */
import { effectsOf, secretDayInputSchema, secretInputSchema, secretNameSchema, secretsOfKinds, secretsUsed, secretsView, settingsOf, useMismatch, type SecretsView, type SettingEffect, type SettingsValues } from "@planner/core";
import { listSecrets, notifyEvent, removeNamedSecret, safeErrorText, saveNamedSecret, saveSecretDay, SettingsError, type Db, type SettingsKeys } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { tellPages } from "./events";
import { jsonBody } from "./input";

export interface SecretRouteDeps {
  db: Db;
  /** What this api can seal with. Without a key, a secret of its use can't be saved, and the page says so. */
  keys: SettingsKeys;
  /** The settings in use, for which secret each setting names. */
  values: () => SettingsValues;
  /** Runs after a secret that settings use is saved or removed, as after a change of those settings (settings-follow.ts). A failure here doesn't undo the save. */
  changed?: (what: readonly SettingEffect[]) => Promise<void>;
  now?: () => Date;
}

export function registerSecretRoutes(app: Hono, deps: SecretRouteDeps): void {
  const { db, keys } = deps;
  const now = deps.now ?? (() => new Date());
  // By the settings there are with the connections in use: each one's tokens are settings of its own.
  const uses = () => secretsUsed(settingsOf(deps.values()), deps.values());
  const view = async (): Promise<SecretsView> => ({
    canSave: { read: keys.settings !== undefined, write: keys.write !== undefined },
    secrets: secretsView(await listSecrets(db), uses(), secretsOfKinds(deps.values()["terminals.pods"])),
  });

  /** A name from the address, or the answer that refuses it. The name is never repeated: someone may have pasted the token there. */
  const nameOf = (c: Context): { name: string } | { response: Response } => {
    const name = secretNameSchema.safeParse(c.req.param("name"));
    return name.success ? { name: name.data } : { response: c.json({ error: name.error.issues[0]?.message ?? "That isn't a name for a secret." }, 400) };
  };

  const announce = () => tellPages(() => notifyEvent(db, { type: "settings.changed" }), "Couldn't announce the new settings");
  /** Whatever uses the secret follows its change, and every open window hears of it. Answers with the new list. */
  const followed = async (c: Context, name: string): Promise<Response> => {
    const effects = effectsOf(settingsOf(deps.values()), uses().filter((usage) => usage.name === name).map((usage) => usage.id));
    if (effects.length > 0) await deps.changed?.(effects).catch((error: unknown) => log.warn(`A secret changed, but not everything follows yet: ${safeErrorText(error)}`));
    await announce();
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

  // Only the day a saved secret runs out: the banner and the daily check go by it, and nothing is built from it.
  app.put("/api/secrets/:name/expires", async (c) => {
    const named = nameOf(c);
    if ("response" in named) return named.response;
    const body = await jsonBody(c, secretDayInputSchema, "day");
    if ("response" in body) return body.response;
    if (!(await saveSecretDay(db, named.name, body.value.expiresAt))) return c.json({ error: `There's no secret ${named.name} saved, so there's no day to give it. Save the secret first, in Settings, under Secrets.` }, 404);
    await announce();
    return c.json(await view());
  });

  app.delete("/api/secrets/:name", async (c) => {
    const named = nameOf(c);
    if ("response" in named) return named.response;
    if (!(await removeNamedSecret(db, named.name, now()))) return c.json({ error: `There's no secret ${named.name} to remove. Settings, under Secrets, lists the ones that are saved.` }, 404);
    return followed(c, named.name);
  });
}
