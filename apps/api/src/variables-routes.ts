/**
 * The variables, for Settings › Variables (PLAN.md M38): the texts a setting names as
 * `${variable:name}`. GET /api/variables lists mine with their values, sluis's own with what
 * they are now, a name a setting uses that isn't there, and which settings use each. PUT
 * /api/variables/:name writes one of mine and DELETE takes it out, in variables.jsonc in the
 * data folder; POST /api/variables/open opens that file in this computer's editor.
 *
 * Changing one changes the settings that name it, so whatever follows those follows here too
 * (settings-follow.ts), and it's my yes to the restricted ones among them, as a change of the
 * setting itself in the window is. The public port only, behind the app's own key: no agent and
 * no job changes one (CLAUDE.md, hard rules 1 and 3).
 *
 * A variable is plain text that shows, so one with a saved secret's value in it is refused, as a
 * kind's config file is (hard rule 7). The value is compared here and never sent back.
 */
import { isSettingId, SETTINGS, variableInputSchema, variableUsers, variablesView, type VariablesView } from "@planner/core";
import { listSecrets, readTerminalSecrets, safeErrorText, type Db, type SettingsKeys } from "@planner/db";
import { VariablesFileError, type SettingsStore, type VariablesChange } from "@planner/settings";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { jsonBody } from "./input";

export interface VariablesRouteDeps {
  db: Db;
  /** To compare a value with the saved secrets'. */
  keys: SettingsKeys;
  store: Pick<SettingsStore, "state" | "variables">;
  open?: ((file: string) => Promise<void>) | undefined;
  followed?: (() => Promise<void>) | undefined;
  /** Asks the chat model's server for its context (chat-context.ts). The windows hear it when that changes a variable. */
  lookAtChat?: (() => Promise<void>) | undefined;
}

/** A shorter value is in many a text by chance, and no key (as core's secretInConfigFiles). */
const SHORTEST_SECRET = 8;

export function registerVariablesRoutes(app: Hono, deps: VariablesRouteDeps): void {
  const { db, store } = deps;
  const { variables } = store;

  const view = (): VariablesView => {
    const { written, held, variables: now } = store.state();
    // A line that waits for my yes names its variables as well: what it would use is there to see.
    const users = [written, held].flatMap((lines) => variableUsers(lines, (id) => (isSettingId(id) ? SETTINGS[id].title : id)));
    return { variables: variablesView(now.mine, now.system, users), problems: [...variables.problems()] };
  };

  const changed = async (c: Context, change: VariablesChange): Promise<Response> => {
    try {
      await variables.change(change);
    } catch (error) {
      if (error instanceof VariablesFileError) return c.json({ error: error.message }, 409);
      throw error;
    }
    await deps.followed?.().catch((error: unknown) => log.warn(`The variable was saved, but not everything follows yet: ${safeErrorText(error)}`));
    return c.json(view());
  };

  app.get("/api/variables", (c) => {
    void deps.lookAtChat?.();
    return c.json(view());
  });

  app.put("/api/variables/:name", async (c) => {
    const body = await jsonBody(c, variableInputSchema, "variable");
    if ("response" in body) return body.response;
    const name = c.req.param("name");
    const { value } = body.value;
    const saved = await readTerminalSecrets(db, deps.keys, (await listSecrets(db)).map((secret) => secret.name));
    if ([...saved.values.values()].some((secret) => secret.length >= SHORTEST_SECRET && value.includes(secret))) {
      return c.json({ error: "That holds the value of a saved secret, and a variable is kept as plain text. Name the secret in the setting instead, as ${secret:name}. Nothing was saved." }, 400);
    }
    return changed(c, { set: { [name]: value } });
  });

  app.delete("/api/variables/:name", (c) => changed(c, { remove: [c.req.param("name")] }));

  app.post("/api/variables/open", async (c) => {
    if (!deps.open) return c.json({ error: `This sluis can't open a file for you. variables.jsonc is at ${variables.file}.` }, 404);
    try {
      await variables.create();
      await deps.open(variables.file);
    } catch (error) {
      return c.json({ error: `variables.jsonc couldn't be opened: ${safeErrorText(error)} It's at ${variables.file}.` }, 500);
    }
    return c.json({ file: variables.file });
  });
}
