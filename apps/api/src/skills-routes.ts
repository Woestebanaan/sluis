/**
 * The skills on the public port (PLAN.md M29; core's skills.ts): what Settings › AI › Skills shows and
 * does. GET /api/skills is every folder of the skills folder, with what's wrong in one that can't
 * be used, how often each was given to the agent, and what the agent wrote that wants looking at.
 * GET /api/skills/:name is what one says, to read before it's switched on. Which are on is a
 * setting (`ai.skills.on`), which the settings' own route changes: nothing here switches one on.
 *
 * POST /api/skills/:name/use gives a skill's instructions for a question I named it in (/name in
 * the message box), and counts it as used. POST /api/skills/open opens the folder in this
 * computer's file manager and POST /api/skills/:name/open a skill's SKILL.md in its editor, both
 * as the store names them, never by a path from the request. DELETE takes a skill's folder away,
 * once it's off: a name left switched on would switch on the next skill that takes it.
 *
 * The click a skill of the agent's waits for is held here, as Save is for a memory
 * (memories-routes.ts): the agent proposes on the internal port, and
 * POST /api/skills/changes/:id/save writes it, POST …/drop leaves the folder as it is.
 * POST /api/skills/changes/seen says I looked at what was saved while asking was switched off.
 */
import { DEFAULT_SETTINGS, SkillsFolderError, type PlannerEvent, type SettingsValues, type SkillRead, type SkillsView } from "@planner/core";
import { countSkillLoad, dropSkillChange, forgetSkill, listSkillChangesToSee, markSkillChangesSeen, notifyEvent, readSkillChange, readSkillLoads, safeErrorText, saveSkillChange, type Db } from "@planner/db";
import type { SkillsStore } from "@planner/skills";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";

export interface SkillRouteDeps {
  db: Db;
  skills: SkillsStore;
  /** Opens a file or a folder in whatever this computer opens it with: the desktop app's (open-file.ts). Without it, the page shows where the folder is. */
  open?: (file: string) => Promise<void>;
  /** The settings in use: which skills are on. The defaults without it. */
  values?: () => SettingsValues;
  now?: () => Date;
  announce?: (event: PlannerEvent) => Promise<void>;
}

export function registerSkillRoutes(app: Hono, deps: SkillRouteDeps): void {
  const { db, skills } = deps;
  const now = deps.now ?? (() => new Date());
  const values = deps.values ?? (() => DEFAULT_SETTINGS);
  const notify = deps.announce ?? ((event: PlannerEvent) => notifyEvent(db, event));
  const announce = async () => {
    try {
      await notify({ type: "skills.changed" });
    } catch (error) {
      log.warn(`Couldn't tell open pages about a skill: ${safeErrorText(error)}`);
    }
  };

  /** What the folder wouldn't take or give is answered in its words. */
  const told = async (c: Context, work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof SkillsFolderError) return c.json({ error: error.message }, 409);
      throw error;
    }
  };
  const open = async (c: Context, file: string | undefined) => {
    if (!deps.open) return c.json({ error: `This sluis can't open a file for you. The skills are in ${skills.folder}.` }, 404);
    if (!file) return c.json({ error: "That skill has no SKILL.md that can be opened. Look at its folder." }, 404);
    try {
      await deps.open(file);
    } catch (error) {
      return c.json({ error: `It couldn't be opened: ${safeErrorText(error)} It's at ${file}.` }, 500);
    }
    return c.json({ file });
  };

  app.get("/api/skills", (c) =>
    told(c, async () => {
      const [found, loads, fromAgent] = await Promise.all([skills.list(), readSkillLoads(db), listSkillChangesToSee(db)]);
      const view: SkillsView = {
        folder: skills.folder,
        canOpen: deps.open !== undefined,
        skills: found.map((skill) => ({ ...skill, loads: loads.get(skill.name)?.loads ?? 0, loadedAt: loads.get(skill.name)?.loadedAt ?? null })),
        fromAgent,
      };
      return c.json(view);
    }),
  );

  app.post("/api/skills/open", async (c) => {
    // Made first, so there's a folder to put one in.
    if (deps.open) await skills.create();
    return open(c, skills.folder);
  });

  const NO_CHANGE = "That skill of the agent's isn't kept anymore. Ask the agent again if you still want it.";

  // I looked at what was saved without asking: the mark for it goes. Before the routes that take an id.
  app.post("/api/skills/changes/seen", async (c) => {
    const seen = await markSkillChangesSeen(db, now());
    if (seen > 0) await announce();
    return c.json({ seen });
  });

  app.get("/api/skills/changes/:id", async (c) => {
    const change = await readSkillChange(db, c.req.param("id"));
    return change ? c.json(change) : c.json({ error: NO_CHANGE }, 404);
  });

  // My click: the skill becomes what the agent wrote, as it was shown.
  app.post("/api/skills/changes/:id/save", (c) =>
    told(c, async () => {
      const saved = await saveSkillChange(db, skills, c.req.param("id"), now());
      if (!saved) return c.json({ error: NO_CHANGE }, 404);
      if ("problem" in saved) return c.json({ error: saved.problem }, 409);
      await announce();
      return c.json(saved.change);
    }),
  );

  app.post("/api/skills/changes/:id/drop", async (c) => {
    const dropped = await dropSkillChange(db, c.req.param("id"), now());
    if (!dropped) return c.json({ error: NO_CHANGE }, 404);
    await announce();
    return c.json(dropped);
  });

  app.get("/api/skills/:name", (c) =>
    told(c, async () => {
      const name = c.req.param("name");
      const file = c.req.query("file");
      const read = await skills.read(name, file);
      if ("problem" in read) return c.json({ error: read.problem }, 404);
      const files = (await skills.list()).find((skill) => skill.name === name)?.files ?? [];
      return c.json({ name, ...(file ? { file } : {}), text: read.text, files } satisfies SkillRead);
    }),
  );

  app.post("/api/skills/:name/use", (c) =>
    told(c, async () => {
      const name = c.req.param("name");
      if (!values()["ai.skills.enabled"] || !values()["ai.skills.on"].includes(name)) return c.json({ error: `The skill ${name} isn't switched on. Switch it on in Settings, under AI, Skills.` }, 409);
      const read = await skills.read(name);
      if ("problem" in read) return c.json({ error: read.problem }, 404);
      await countSkillLoad(db, name, now());
      await announce();
      return c.json({ name, text: read.text });
    }),
  );

  app.post("/api/skills/:name/open", async (c) => open(c, await skills.fileOf(c.req.param("name"))));

  app.delete("/api/skills/:name", (c) =>
    told(c, async () => {
      const name = c.req.param("name");
      if (values()["ai.skills.on"].includes(name)) return c.json({ error: `The skill ${name} is switched on. Switch it off first.` }, 409);
      if (!(await skills.remove(name))) return c.json({ error: `There's no skill ${name} in ${skills.folder}.` }, 404);
      await forgetSkill(db, name, now());
      await announce();
      return c.json({ removed: name });
    }),
  );
}
