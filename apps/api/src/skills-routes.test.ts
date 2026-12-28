/**
 * The skills on the public port (skills-routes.ts; PLAN.md M29), on a skills folder of the test's
 * own: what's in it with what's on and how often each was used, one read, named, opened and taken
 * away, and my click on a skill the agent wrote.
 */
import { DEFAULT_SETTINGS, skillChangeSchema, skillReadSchema, skillsViewSchema, type PlannerEvent, type SettingsValues, type SkillProposalRequest } from "@planner/core";
import { proposeSkillChange, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openSkillsStore, type SkillsStore } from "@planner/skills";
import { Hono } from "hono";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerErrors } from "./errors";
import { registerSkillRoutes } from "./skills-routes";

const NOW = new Date("2026-12-17T09:00:00.000Z");
const NEW: SkillProposalRequest = { action: "new", description: "Reading a web page.", instructions: "1. Open it.\n2. Search it.", threadId: "chat_1" };

let db: Db;
let close: () => Promise<void>;
let data: string;
let skills: SkillsStore;
let values: SettingsValues;
let events: PlannerEvent[];
let opened: string[];
let app: Hono;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  data = mkdtempSync(path.join(tmpdir(), "sluis-skills-routes-"));
  skills = openSkillsStore(path.join(data, "skills"));
  values = { ...DEFAULT_SETTINGS };
  events = [];
  opened = [];
  app = new Hono().onError(answerErrors);
  registerSkillRoutes(app, { db, skills, values: () => values, now: () => NOW, announce: async (event) => void events.push(event), open: async (file) => void opened.push(file) });
});
afterEach(async () => {
  rmSync(data, { recursive: true, force: true });
  await close();
});

const put = (file: string, text: string) => {
  const at = path.join(skills.folder, file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
};
const send = (method: string, at: string) => app.request(at, { method });
const view = async () => skillsViewSchema.parse(await (await send("GET", "/api/skills")).json());
const answer = async (response: Response) => [response.status, ((await response.json()) as { error?: string }).error];
const propose = async (name: string, request = NEW, ask = true) => {
  const proposed = await proposeSkillChange(db, skills, name, request, { ask, on: values["ai.skills.on"], now: NOW });
  if ("problem" in proposed) throw new Error(proposed.problem);
  return proposed.change;
};

describe("the skills folder on the page", () => {
  it("is empty before there's one, and is made when I open it", async () => {
    expect(await view()).toEqual({ folder: skills.folder, canOpen: true, skills: [], fromAgent: [] });
    expect(existsSync(skills.folder)).toBe(false);
    expect((await send("POST", "/api/skills/open")).status).toBe(200);
    expect(existsSync(skills.folder)).toBe(true);
    expect(opened).toEqual([skills.folder]);
  });

  it("says what's wrong with one that can't be used, and how often the others were", async () => {
    put("web/SKILL.md", "---\ndescription: Web pages.\n---\nRead it.");
    put("web/references/sites.md", "Sites");
    put("half/SKILL.md", "Nothing at the top.");
    values["ai.skills.on"] = ["web"];
    expect(await (await send("POST", "/api/skills/web/use")).json()).toEqual({ name: "web", text: "Read it." });
    expect((await view()).skills).toEqual([
      expect.objectContaining({ name: "half", problem: expect.stringContaining("two lines of ---"), loads: 0, loadedAt: null }),
      expect.objectContaining({ name: "web", files: ["references/sites.md"], size: 8, loads: 1, loadedAt: NOW.toISOString() }),
    ]);
    expect(events).toEqual([{ type: "skills.changed" }]);
  });

  it("gives one to read, on or off, and another file of it, and nothing outside it", async () => {
    put("web/SKILL.md", "---\ndescription: Web pages.\n---\nRead it.");
    put("web/a.md", "A");
    writeFileSync(path.join(data, "write.key"), "the key");
    expect(skillReadSchema.parse(await (await send("GET", "/api/skills/web")).json())).toEqual({ name: "web", text: "Read it.", files: ["a.md"] });
    expect(await (await send("GET", "/api/skills/web?file=a.md")).json()).toMatchObject({ file: "a.md", text: "A" });
    for (const at of ["/api/skills/web?file=../../write.key", `/api/skills/web?file=${encodeURIComponent(path.join(data, "write.key"))}`, "/api/skills/..%2F..%2Fwrite.key", "/api/skills/%2E%2E"]) {
      const response = await send("GET", at);
      expect([at, response.status]).toEqual([at, 404]);
      expect(await response.text()).not.toContain("the key");
    }
  });

  it("names one only while it's on, and while skills are used at all", async () => {
    put("web/SKILL.md", "---\ndescription: Web pages.\n---\nRead it.");
    expect(await answer(await send("POST", "/api/skills/web/use"))).toEqual([409, "The skill web isn't switched on. Switch it on in Settings, under AI, Skills."]);
    values["ai.skills.on"] = ["web"];
    values["ai.skills.enabled"] = false;
    expect((await send("POST", "/api/skills/web/use")).status).toBe(409);
  });

  it("opens a skill's own file, and says where the folder is when nothing opens here", async () => {
    put("web/SKILL.md", "---\ndescription: Web pages.\n---\nRead it.");
    expect((await send("POST", "/api/skills/web/open")).status).toBe(200);
    expect(opened.at(-1)).toMatch(/skills[/\\]web[/\\]SKILL\.md$/);
    expect((await send("POST", "/api/skills/none/open")).status).toBe(404);
    const bare = new Hono().onError(answerErrors);
    registerSkillRoutes(bare, { db, skills });
    expect((await bare.request("/api/skills/open", { method: "POST" })).status).toBe(404);
  });

  it("takes one away once it's off, with what waited for it", async () => {
    put("web/SKILL.md", "---\ndescription: Web pages.\n---\nRead it.");
    values["ai.skills.on"] = ["web"];
    const change = await propose("web", { action: "change", find: "Read it.", replace: "Read it all." });
    expect(await answer(await send("DELETE", "/api/skills/web"))).toEqual([409, "The skill web is switched on. Switch it off first."]);
    values["ai.skills.on"] = [];
    expect((await send("DELETE", "/api/skills/web")).status).toBe(200);
    expect(await view()).toMatchObject({ skills: [], fromAgent: [] });
    expect((await send("POST", `/api/skills/changes/${change.id}/save`)).status).toBe(409);
    expect((await send("DELETE", "/api/skills/web")).status).toBe(404);
  });
});

describe("my click on a skill the agent wrote", () => {
  it("writes its SKILL.md, and leaves it off", async () => {
    const change = await propose("web");
    expect((await view()).fromAgent).toEqual([change]);
    const saved = skillChangeSchema.parse(await (await send("POST", `/api/skills/changes/${change.id}/save`)).json());
    expect(saved).toMatchObject({ status: "saved", seen: true });
    expect(readFileSync(path.join(skills.folder, "web", "SKILL.md"), "utf8")).toBe("---\nname: web\ndescription: Reading a web page.\n---\n\n1. Open it.\n2. Search it.\n");
    expect(values["ai.skills.on"]).toEqual([]);
    expect(events).toEqual([{ type: "skills.changed" }]);
  });

  it("leaves the folder as it is when I don't want it, and says what's wrong when it no longer fits", async () => {
    const change = await propose("web");
    expect(await (await send("POST", `/api/skills/changes/${change.id}/drop`)).json()).toMatchObject({ status: "dropped" });
    expect(existsSync(skills.folder)).toBe(false);
    const other = await propose("other");
    put("other/SKILL.md", "---\ndescription: Mine.\n---\nMine.");
    expect(await answer(await send("POST", `/api/skills/changes/${other.id}/save`))).toEqual([409, "There's a skill other by now. Remove it first, or ask the agent again."]);
    for (const at of ["/api/skills/changes/none/save", "/api/skills/changes/none/drop"]) expect((await send("POST", at)).status).toBe(404);
    expect((await send("GET", "/api/skills/changes/none")).status).toBe(404);
  });

  it("says I looked at what was saved without asking", async () => {
    await propose("web", NEW, false);
    expect((await view()).fromAgent).toMatchObject([{ status: "saved", seen: false }]);
    expect(await (await send("POST", "/api/skills/changes/seen")).json()).toEqual({ seen: 1 });
    expect((await view()).fromAgent).toEqual([]);
  });
});
