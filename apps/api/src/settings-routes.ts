/**
 * The settings, for the settings page (PLAN.md milestone 28). They are lines of settings.jsonc in
 * the data folder, which the settings store reads, watches and writes (packages/settings); these
 * routes are the window's way to it. GET /api/settings says each setting's value in use, where
 * it's from (its default, what sluis found in a tool, or the file), what counts without the
 * file, what's wrong in the file, and which lines wait for my yes. PATCH /api/settings writes
 * lines, by id, and takes lines out; all or nothing. POST /api/settings/confirm says yes to
 * restricted lines that were changed outside the app, which aren't used before that: each with
 * what the page showed for it, so a yes is never to a value I didn't see. POST
 * /api/settings/rename gives each line under an id its setting had before its id of today, in
 * place, keeping the file as it was beside it (M36): Rename them, at the top of the page. POST
 * /api/settings/open opens the file itself in this computer's editor.
 *
 * GET /api/settings/proposals/:id reads a change the chat agent proposed (PLAN.md M33), each line
 * with its value now, for its card in the chat; POST …/apply writes its lines as PATCH does, all
 * or none, and only while each is still what it was when proposed; POST …/decline says no. The
 * agent keeps a proposal on its own port and applies none: only my click here does.
 *
 * POST /api/settings/ai/models asks a model server for its own list of models and POST
 * /api/settings/ai/efforts for the effort levels a model has (model-list.ts); they save no
 * setting, only the levels a server named, for when it can't say.
 *
 * No token passes here in either direction: none is in the file, and a setting that needs one
 * holds a secret's name (secrets-routes.ts; CLAUDE.md, hard rule 7). A kind of terminal's config
 * file is text in the file, so one that holds a saved secret's value is refused. Changing a setting changes
 * nothing in Jira or Azure DevOps, and starts nothing but a read. The public port only: the
 * internal port has none of these routes. The agent reads the settings through its own port,
 * handed their state and never the store (agent-settings.ts, PLAN.md M33), and changes none: the
 * file is written for nobody but the app's own window (hard rule 1).
 */
import {
  checkSetting,
  isSettingId,
  secretInConfigFiles,
  modelEffortsInputSchema,
  modelListInputSchema,
  SETTINGS,
  settingsChangeSchema,
  settingsConfirmSchema,
  settingsProposalView,
  settingValueWords,
  type ModelEfforts,
  type SettingId,
  type SettingsValues,
  type SettingsView,
} from "@planner/core";
import {
  decideSettingsProposal,
  isKnownPerson,
  listSecrets,
  readMappingFound,
  readModelEfforts,
  readModelKeyFor,
  readSettingsProposal,
  readTerminalSecrets,
  saveModelContext,
  saveModelEfforts,
  safeErrorText,
  storedItemsOf,
  type Db,
  type KeptSettingsProposal,
  type SettingsKeys,
} from "@planner/db";
import { SettingsFileError, type SettingsStore } from "@planner/settings";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import type { z } from "zod";
import { listModels, modelEfforts } from "./model-list";

export interface SettingsRouteDeps {
  db: Db;
  /** What this api can open a model's saved key with, to ask its server which models it has. */
  keys: SettingsKeys;
  /** CONNECTORS_MODE=fixtures: the app runs on sample data, so the page says the connections aren't used. */
  sampleData: boolean;
  /** settings.jsonc, as the store has it. */
  store: Pick<SettingsStore, "file" | "state" | "change" | "confirm" | "rename" | "create" | "chatContext">;
  /** Opens a file in whatever this computer opens it with: the desktop app's (open-file.ts). Without it, the page shows where the file is. */
  open?: (file: string) => Promise<void>;
  /**
   * Waits until whatever follows the settings has followed the last change (settings-follow.ts):
   * the writers go by the new connections and mapping before the answer, so a change I make
   * right after goes where the settings say.
   */
  followed?: () => Promise<void>;
  /** Asks the chat model's server for its context, for the Variables page (chat-context.ts). */
  lookAtChat?: () => Promise<void>;
  /** How a model server is asked for its models. The tests give their own. */
  send?: typeof fetch;
  now?: () => Date;
}

/**
 * Reads a form's body. The schemas' messages are whole sentences for me, so a refusal is those,
 * with which fields they're about for the page to mark.
 */
async function formBody<T extends z.ZodType>(c: Context, schema: T): Promise<{ value: z.output<T> } | { response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { response: c.json({ error: "Those settings aren't valid JSON." }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return { value: parsed.data };
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[issue.path.filter((part) => typeof part === "string").join(".") || "form"] ??= issue.message;
  return { response: c.json({ error: [...new Set(Object.values(fields))].join(" "), fields }, 400) };
}

/** The settings that say who I am in a tool: a person the sync has seen there. */
const ME: readonly SettingId[] = ["connections.jira.me", "connections.azureDevOps.me"];

export function registerSettingsRoutes(app: Hono, deps: SettingsRouteDeps): void {
  const { db, keys, store } = deps;
  const now = deps.now ?? (() => new Date());

  const view = async (): Promise<SettingsView> => {
    // The values as they are when this answers, after the database: a change saved while it was read is in them.
    const mappingFound = await readMappingFound(db);
    const state = store.state();
    return {
      file: store.file,
      canOpen: deps.open !== undefined,
      sampleData: deps.sampleData,
      values: state.values,
      written: state.written,
      from: state.from,
      withoutFile: state.withoutFile,
      problems: state.problems,
      held: state.held,
      lineNumbers: state.lineNumbers,
      mappingFound,
    };
  };

  /** A refusal the page shows under the settings it's about. */
  const refused = (c: Context, fields: Partial<Record<string, string>>, status: 400 | 409) =>
    c.json({ error: `${[...new Set(Object.values(fields))].join(" ")} Nothing was saved.`, fields }, status);

  /**
   * What a change is refused for besides each value's own check: Azure DevOps numbers work items
   * per organization, so another organization's items would take the place of the ones stored,
   * and a draft waiting for one would be applied to the other.
   */
  const otherOrganization = async (before: SettingsValues, after: string | undefined): Promise<string | undefined> => {
    const was = before["connections.azureDevOps.organization"];
    if (!was || !after || was.toLowerCase() === after.toLowerCase()) return undefined;
    const items = await storedItemsOf(db, "azure-devops");
    if (items === 0) return undefined;
    return `sluis holds ${items} work items read from the organization "${was}". Azure DevOps numbers work items per organization, so those of "${after}" would take their place. To switch organizations, reset the work items first, in Settings, under About.`;
  };

  const answer = async (c: Context): Promise<Response> => {
    await deps.followed?.().catch((error: unknown) => log.warn(`The settings were saved, but not everything follows yet: ${safeErrorText(error)}`));
    return c.json(await view());
  };

  app.get("/api/settings", async (c) => c.json(await view()));

  /**
   * A change as the page makes it, checked in full and saved, or what's refused under which
   * setting with the status to answer: PATCH's, and my Apply of a change the agent proposed.
   */
  type Refusal = { fields: Partial<Record<string, string>>; status: 400 | 409 } | { error: string };
  const change = async (set: Record<string, unknown>, reset: readonly string[]): Promise<Refusal | undefined> => {
    const state = store.state();

    // Each value by its own check first, so the page can say under which setting what is wrong.
    const fields: Record<string, string> = {};
    const after: Record<string, unknown> = { ...state.values };
    for (const id of reset) {
      if (!isSettingId(id)) fields[id] = `There's no setting ${id}.`;
      else after[id] = state.withoutFile[id];
    }
    for (const [id, value] of Object.entries(set)) {
      const checked = checkSetting(SETTINGS, id, value, state.variables);
      if ("problem" in checked) fields[id] = checked.problem.startsWith(`${id}: `) ? checked.problem.slice(id.length + 2) : checked.problem;
      else after[id] = checked.value ?? (isSettingId(id) ? state.withoutFile[id] : undefined);
    }
    if (Object.keys(fields).length > 0) return { fields, status: 400 };

    // Then what only the database can say.
    const candidate = after as SettingsValues;
    for (const id of ME) {
      const person = Object.hasOwn(set, id) ? candidate[id] : undefined;
      if (typeof person === "string" && !(await isKnownPerson(db, person))) {
        fields[id] = "That isn't someone the sync has seen. Pick a person from the list, which fills once the connection has been read.";
      }
    }
    // A kind of terminal's config file would hold a secret as plain text in settings.jsonc: compared here, and never sent back.
    if (Object.hasOwn(set, "terminals.kinds")) {
      const saved = await readTerminalSecrets(db, keys, (await listSecrets(db)).map((secret) => secret.name));
      const found = secretInConfigFiles(candidate["terminals.kinds"], saved.values.values());
      if (found) fields["terminals.kinds"] = `${found.path} in ${found.kind} holds the value of a saved secret, and a config file is kept as plain text in settings.jsonc. Write \${secret:name} there instead, with the name it has under Secrets: sluis fills it in when a terminal starts.`;
    }
    if (Object.keys(fields).length > 0) return { fields, status: 400 };
    // What's refused although every value passes its own check.
    const together: Partial<Record<SettingId, string>> = {};
    const organization = await otherOrganization(state.values, candidate["connections.azureDevOps.organization"]);
    if (organization) together["connections.azureDevOps.organization"] = organization;
    if (Object.keys(together).length > 0) return { fields: together, status: 409 };

    try {
      await store.change({ set, reset: [...reset] });
    } catch (error) {
      if (error instanceof SettingsFileError) return { error: error.message };
      throw error;
    }
    return undefined;
  };

  app.patch("/api/settings", async (c) => {
    const body = await formBody(c, settingsChangeSchema);
    if ("response" in body) return body.response;
    const refusal = await change(body.value.set, body.value.reset);
    if (refusal && "error" in refusal) return c.json({ error: refusal.error }, 409);
    if (refusal) return refused(c, refusal.fields, refusal.status);
    return answer(c);
  });

  // A change to the settings the agent proposed (PLAN.md M33): read for its card, and applied or not by my click
  // here, never by the agent. Apply writes all its lines as a change on the page does, or none of them.
  const proposalOf = async (c: Context): Promise<{ kept: KeptSettingsProposal } | { response: Response }> => {
    const kept = await readSettingsProposal(db, c.req.param("id") ?? "");
    return kept ? { kept } : { response: c.json({ error: "That change to the settings isn't kept anymore: a reset took it, or another data folder is open." }, 404) };
  };
  const decided = (kept: KeptSettingsProposal) => (kept.status === "applied" ? "It was applied already." : "You said not to apply it, so it can't be applied. Ask the agent again.");

  app.get("/api/settings/proposals/:id", async (c) => {
    const found = await proposalOf(c);
    return "response" in found ? found.response : c.json(settingsProposalView(found.kept, store.state().values));
  });

  app.post("/api/settings/proposals/:id/apply", async (c) => {
    const found = await proposalOf(c);
    if ("response" in found) return found.response;
    const { kept } = found;
    if (kept.status !== "open") return c.json({ error: decided(kept) }, 409);
    // Its lines as the card shows them: one kept under an id its setting had before is applied under its id of today.
    const { lines } = settingsProposalView(kept, store.state().values);
    const changed = lines.filter((line) => line.changed);
    if (changed.length > 0) {
      const which = changed.map((line) => `${line.title} changed since the agent proposed this: it's ${settingValueWords(line.now)} now, and was ${settingValueWords(line.before)}`).join("; ");
      return c.json({ error: `${which}. Nothing was changed. Ask the agent again, or change it in Settings.` }, 409);
    }
    const refusal = await change(Object.fromEntries(lines.filter((line) => !line.reset).map((line) => [line.id, line.after])), lines.filter((line) => line.reset).map((line) => line.id));
    if (refusal) {
      const why = "error" in refusal ? refusal.error : [...new Set(Object.entries(refusal.fields).map(([id, problem]) => `${isSettingId(id) ? SETTINGS[id].title : id}: ${problem}`))].join(" ");
      return c.json({ error: `${why} Nothing was changed.` }, "error" in refusal ? 409 : refusal.status);
    }
    await deps.followed?.().catch((error: unknown) => log.warn(`The settings were saved, but not everything follows yet: ${safeErrorText(error)}`));
    const applied = (await decideSettingsProposal(db, kept.id, "applied", now())) ?? kept;
    return c.json(settingsProposalView(applied, store.state().values));
  });

  app.post("/api/settings/proposals/:id/decline", async (c) => {
    const found = await proposalOf(c);
    if ("response" in found) return found.response;
    if (found.kept.status !== "open") return c.json({ error: decided(found.kept) }, 409);
    const declined = (await decideSettingsProposal(db, found.kept.id, "declined", now())) ?? found.kept;
    return c.json(settingsProposalView(declined, store.state().values));
  });

  // Yes to lines of the file that were changed outside the app and decide where a token is sent,
  // what a change of mine writes, or what the agent may save without asking. Each comes with what the page showed for it, and the store
  // takes only a line that still says that; one that isn't held (any more) is left as it is.
  app.post("/api/settings/confirm", async (c) => {
    const body = await formBody(c, settingsConfirmSchema);
    if ("response" in body) return body.response;
    const { lines } = body.value;
    try {
      // What the file says is in use only after the yes: checked as a change in the window would be.
      // The value checked is the one the yes is to: the store refuses the yes when the line says another.
      const waiting = lines["connections.azureDevOps.organization"];
      if (typeof waiting === "string") {
        const organization = await otherOrganization(store.state().values, waiting);
        if (organization) return c.json({ error: `${organization} Nothing changed.`, fields: { "connections.azureDevOps.organization": organization } }, 409);
      }
      await store.confirm(lines);
    } catch (error) {
      if (error instanceof SettingsFileError) return c.json({ error: error.message, ...(Object.keys(error.fields).length > 0 ? { fields: error.fields } : {}) }, 409);
      throw error;
    }
    return answer(c);
  });

  // Rename them (M36): every line of the file under an id its setting had before gets its id of today, in place. No
  // value in use changes; the store keeps the file as it was beside it first.
  app.post("/api/settings/rename", async (c) => {
    try {
      await store.rename();
    } catch (error) {
      if (error instanceof SettingsFileError) return c.json({ error: error.message }, 409);
      throw error;
    }
    return answer(c);
  });

  // Open settings.jsonc (the command menu's, and a row's gear on the page): the file itself, in
  // this computer's editor, made first when there's none yet. Which file is the store's to say; nothing in the request names one.
  app.post("/api/settings/open", async (c) => {
    if (!deps.open) return c.json({ error: `This sluis can't open a file for you. settings.jsonc is at ${store.file}.` }, 404);
    try {
      await store.create();
      await deps.open(store.file);
    } catch (error) {
      return c.json({ error: `settings.jsonc couldn't be opened: ${safeErrorText(error)} It's at ${store.file}.` }, 500);
    }
    return c.json({ file: store.file });
  });

  /**
   * A model's saved key, for the address the settings have for that model and no other: any
   * other address gets the key I type for it, or none. The model's name needn't be set yet,
   * since the list asked for here is what it's picked from.
   */
  const savedKeyFor = async (which: "chat" | "embeddings" | undefined, baseUrl: string): Promise<string | undefined> =>
    which ? readModelKeyFor(db, keys, store.state().values, which, baseUrl) : undefined;

  // A model server's own list, for the page to pick from. Saves nothing; a server that has no list is a 200 with why.
  app.post("/api/settings/ai/models", async (c) => {
    const body = await formBody(c, modelListInputSchema);
    if ("response" in body) return body.response;
    const { baseUrl, apiKey, savedKey } = body.value;
    return c.json(await listModels({ baseUrl, apiKey: apiKey ?? (await savedKeyFor(savedKey, baseUrl)), send: deps.send }));
  });

  // The effort levels a model has, by the server's own account. Saves no setting, only what the server named; `load` is the page's "Load the model and ask".
  app.post("/api/settings/ai/efforts", async (c) => {
    const body = await formBody(c, modelEffortsInputSchema);
    if ("response" in body) return body.response;
    const { baseUrl, apiKey, savedKey, model, load } = body.value;
    const said: ModelEfforts = await modelEfforts({ baseUrl, model, load, apiKey: apiKey ?? (await savedKeyFor(savedKey, baseUrl)), send: deps.send });
    if (said.context) {
      // And what `sluis.chatContext` is, when it's the chat model that was asked about (chat-context.ts).
      await saveModelContext(db, baseUrl, model, said.context, now());
      const { "ai.chat.address": address, "ai.chat.model": chatModel } = store.state().values;
      if (address === baseUrl && chatModel === model) store.chatContext({ address, model, tokens: said.context });
    }
    if ("efforts" in said) {
      await saveModelEfforts(db, baseUrl, model, said.efforts, now());
      return c.json(said);
    }
    // A server that tells only while the model is loaded: what it named the last time stands until it says otherwise.
    const before = said.unknown === "not-loaded" ? await readModelEfforts(db, baseUrl, model) : undefined;
    return c.json(before ? ({ efforts: before, remembered: true, ...(said.problem ? { problem: said.problem } : {}) } satisfies ModelEfforts) : said);
  });
}
