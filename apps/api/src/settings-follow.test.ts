/**
 * What follows a change of the settings (settings-follow.ts; PLAN.md milestone 28), on a real
 * settings store in a folder of this test's own: the writers built again, a read queued, the
 * jobs' times handed to the queue, what was found in a tool forgotten when its address changes,
 * and every open window told. Nothing here reaches a tool: the writers and the queue are lists
 * of what was asked of them.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { jobSchedulesOf, type JobSchedules, type PlannerEvent, type RunnableJob, type FoundOf } from "@planner/core";
import { confirmedSettings, readFound, saveDetectedMe, saveMappingFound, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openSettingsStore, type SettingsStore } from "@planner/settings";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SyncUnavailableError, type JobControl } from "./jobs";
import { followSettings, type SettingsFollowDeps } from "./settings-follow";

const NOW = new Date("2026-12-11T10:00:00Z");
const TIME_ZONE = "Europe/Amsterdam";
const jira = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] };
const jiraFound: FoundOf<"jira"> = {
  tool: "jira",
  at: "2026-12-11T09:00:00.000Z",
  problems: [],
  storyPoints: [{ id: "customfield_10028", name: "Story Points" }],
  sprint: [{ id: "customfield_10020", name: "Sprint" }],
  rank: [],
  startDate: [],
  boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }],
};
const adoFound: FoundOf<"azure-devops"> = { tool: "azure-devops", at: "2026-12-11T09:00:00.000Z", problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints"], boards: [] };

let db: Db;
let close: () => Promise<void>;
let listen: (channel: string, onMessage: (payload: string) => void) => Promise<void>;
let folder: string;
let store: SettingsStore;
let following: Awaited<ReturnType<typeof followSettings>> | undefined;
/** What was asked of the writers and of the queue, in the order it was asked. */
let asked: string[];
let scheduled: { schedules: JobSchedules; timeZone: string }[];
let events: PlannerEvent[];
/** What the writers' build does besides being written down: a test's own failure or wait. */
let building: () => Promise<void>;
let queueDown: boolean;

beforeEach(async () => {
  ({ db, close, listen } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-settings-follow-"));
  store = await openSettingsStore({ folder, watch: false, confirmed: confirmedSettings(db) });
  [asked, scheduled, events, queueDown] = [[], [], [], false];
  building = async () => {};
  await listen("planner_events", (payload) => events.push(JSON.parse(payload) as PlannerEvent));
});
afterEach(async () => {
  following?.stop();
  following = undefined;
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

const down = () => new SyncUnavailableError("The worker hasn't set up the job queue yet. Start the worker, then try again.");
const jobs: Pick<JobControl, "runJob" | "schedule"> = {
  runJob: async (key: RunnableJob) => {
    if (queueDown) throw down();
    asked.push(`run ${key}`);
    return "queued";
  },
  schedule: async (schedules, timeZone) => {
    if (queueDown) throw down();
    scheduled.push({ schedules, timeZone });
  },
};

async function follow(more: Partial<SettingsFollowDeps> = {}): Promise<NonNullable<typeof following>> {
  following = await followSettings({
    db,
    store,
    writers: async () => {
      asked.push("writers");
      await building();
    },
    jobs,
    timeZone: TIME_ZONE,
    now: () => NOW,
    ...more,
  });
  return following;
}

/** Waits until nothing more follows: what follows may itself make something follow, such as what was found being forgotten. One wait covers it. */
async function settled(): Promise<void> {
  await following?.followed();
}

/** Writes the file as an editor would, outside the app's window, and has the store read it. */
async function writeOutside(lines: Record<string, unknown>): Promise<void> {
  writeFileSync(store.file, JSON.stringify(lines, null, 2));
  await store.reload();
}

describe("when sluis starts", () => {
  it("takes what was found in the tools before as the layer under the file, and starts nothing", async () => {
    await saveMappingFound(db, { jira: jiraFound }, NOW);
    await saveDetectedMe(db, "jira", "sanne@example.com", NOW);
    await follow();
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.sprintField": "customfield_10020", "connections.jira.me": "sanne@example.com" });
    expect(store.state().from).toMatchObject({ "mapping.jira.storyPointsField": "found", "connections.jira.me": "found" });
    await settled();
    expect(asked).toEqual([]);
    expect(scheduled).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("a change of the settings", () => {
  it("to a connection builds the writers again, then has what changed read, and tells every open window", async () => {
    const { followed } = await follow();
    await store.change({ set: jira });
    await followed();
    // By the time followed() answers, all of it has happened, the writers first.
    expect(asked).toEqual(["writers", "run poll"]);
    expect(scheduled).toEqual([]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("to the mapping has everything read again with it, and not what changed besides", async () => {
    await follow();
    await store.change({ set: { "mapping.jira.boards": [43] } });
    await settled();
    expect(asked).toEqual(["writers", "run full"]);
    // A connection and the mapping in one change: one build, and the one read that covers both.
    asked = [];
    await store.change({ set: { "connections.azureDevOps.projects": ["Phoenix"], "mapping.azureDevOps.resolvedStatus": "done" } });
    await settled();
    expect(asked).toEqual(["writers", "run full"]);
  });

  it("to when a job runs hands the queue the new times, in this machine's time zone", async () => {
    await follow();
    await store.change({ set: { "jobs.syncChanges.everyMinutes": 10, "jobs.fullSync.at": "02:30", "jobs.dailyCheck.enabled": false } });
    await settled();
    expect(scheduled).toEqual([{ schedules: { poll: { on: true, everyMinutes: 10 }, full: { on: true, at: "02:30" }, notifyDaily: { on: false, at: "09:00" } }, timeZone: TIME_ZONE }]);
    expect(scheduled[0]?.schedules).toEqual(jobSchedulesOf(store.state().values));
    // Nothing of the tools is built or read for a time.
    expect(asked).toEqual([]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("to the chat model, or to what nothing is built from, builds and reads nothing here, and the windows still hear", async () => {
    await follow();
    await store.change({ set: { "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen3.8-27b", "ai.chat.effort": "high", "ai.duplicates.judgeEffort": "high" } });
    await store.change({ set: { "planning.days": "working", "notifications.sync": false } });
    await settled();
    expect(asked).toEqual([]);
    expect(scheduled).toEqual([]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }, { type: "settings.changed" }]);
  });

  it("to the embeddings model is tried at once while duplicate detection is on: the embeddings job runs, and says whether the server makes them", async () => {
    await follow();
    // Off, which it is at first: nothing would be made, so nothing runs.
    await store.change({ set: { "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "listed-but-not-for-embeddings" } });
    await settled();
    expect(asked).toEqual([]);
    // Turned on, it runs; and again for another name, another address, or the name of another secret as its key.
    await store.change({ set: { "ai.duplicates.enabled": true } });
    await settled();
    expect(asked).toEqual(["run embeddings"]);
    await store.change({ set: { "ai.duplicates.embeddingsModel": "qwen3-embedding-0.6b" } });
    await store.change({ set: { "ai.duplicates.embeddingsAddress": "http://localhost:8082/v1" } });
    await store.change({ set: { "ai.duplicates.embeddingsKey": "${secret:chat.key}" } });
    await settled();
    expect(asked).toEqual(["run embeddings", "run embeddings", "run embeddings", "run embeddings"]);
    // What isn't about the embeddings starts no run, and turning duplicate detection off doesn't either.
    asked = [];
    await store.change({ set: { "ai.chat.effort": "high", "ai.duplicates.judgeEffort": "medium" } });
    await store.change({ set: { "ai.duplicates.enabled": false } });
    await settled();
    expect(asked).toEqual([]);
  });

  it("to the embeddings model made in the file follows after my yes to its address, as one made in the window", async () => {
    await follow();
    await store.change({ set: { "ai.duplicates.enabled": true } });
    await settled();
    asked = [];
    // Its name isn't restricted: written in an editor, it counts at once and is tried at once.
    await writeOutside({ "ai.duplicates.enabled": true, "ai.duplicates.embeddingsModel": "qwen3-embedding-0.6b" });
    await settled();
    expect(asked).toEqual(["run embeddings"]);
  });

  it("made in the file itself follows as one made in the window does", async () => {
    await follow();
    await writeOutside({ "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"], "jobs.fullSync.at": "04:00" });
    await settled();
    expect(asked).toEqual(["writers", "run poll"]);
    expect(scheduled.map((one) => one.schedules.full)).toEqual([{ on: true, at: "04:00" }]);
  });

  it("to a restricted line in the file follows only after my yes, and the windows hear that it waits", async () => {
    await follow();
    await writeOutside({ "connections.jira.address": "https://elsewhere.example.net" });
    await settled();
    // No value in use changed: nothing is built or read for a line that isn't used.
    expect(store.state().held).toEqual({ "connections.jira.address": "https://elsewhere.example.net" });
    expect(asked).toEqual([]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);

    await store.confirm({ "connections.jira.address": "https://elsewhere.example.net" });
    await settled();
    expect(store.state().values["connections.jira.address"]).toBe("https://elsewhere.example.net");
    expect(asked).toEqual(["writers", "run poll"]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }, { type: "settings.changed" }]);
  });

  it("follows one thing at a time, in the order the changes came", async () => {
    await follow();
    building = async () => {
      asked.push("writers building");
      await new Promise((resolve) => setTimeout(resolve, 20));
      asked.push("writers built");
    };
    // Two changes before the first has followed.
    await store.change({ set: jira });
    await store.change({ set: { "mapping.jira.boards": [43] } });
    await settled();
    expect(asked).toEqual(["writers", "writers building", "writers built", "run poll", "writers", "writers building", "writers built", "run full"]);
  });

  it("isn't followed any more once that's stopped", async () => {
    const { stop } = await follow();
    stop();
    await store.change({ set: { ...jira, "jobs.fullSync.at": "04:00" } });
    await settled();
    expect(asked).toEqual([]);
    expect(scheduled).toEqual([]);
  });
});

describe("a tool at another address", () => {
  beforeEach(async () => {
    await follow();
    await store.change({ set: { ...jira, "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } });
    await settled();
    // What the worker found in both tools since, and whom each read token belongs to.
    await saveMappingFound(db, { jira: jiraFound, azureDevOps: adoFound }, NOW);
    await saveDetectedMe(db, "jira", "sanne@example.com", NOW);
    await saveDetectedMe(db, "azureDevOps", "daan@example.com", NOW);
    await following?.refound();
    await settled();
    asked = [];
  });

  it("loses what was found at the old one, in the database and in the settings in use, and the other tool keeps its own", async () => {
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "connections.jira.me": "sanne@example.com", "connections.azureDevOps.me": "daan@example.com" });

    await store.change({ set: { "connections.jira.address": "https://another.atlassian.net" } });
    await settled();
    // Another site has other field ids and other people.
    expect(await readFound(db)).toEqual({ mapping: { azureDevOps: adoFound }, me: { azureDevOps: "daan@example.com" } });
    const { values, from } = store.state();
    expect(values["mapping.jira.storyPointsField"]).toBeUndefined();
    expect(values["mapping.jira.sprintField"]).toBeUndefined();
    expect(values["connections.jira.me"]).toBeUndefined();
    expect(from["connections.jira.me"]).toBe("default");
    expect(values).toMatchObject({ "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"], "connections.azureDevOps.me": "daan@example.com" });
    // The new connection is read once: forgetting what was found starts no read of its own.
    expect(asked.filter((one) => one.startsWith("run "))).toEqual(["run poll"]);
    expect(asked[0]).toBe("writers");
  });

  it("is waited for in one go: what forgetting what was found makes follow is done too when the wait ends", async () => {
    await store.change({ set: { "connections.jira.address": "https://another.atlassian.net" } });
    await following?.followed();
    // Built for the new address, and again without what was found at the old one. Nothing is asked after the wait.
    const done = [...asked];
    expect(done.filter((one) => one === "writers")).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual(done);
  });

  it("does the same for Azure DevOps's organization, and a setting that isn't the address forgets nothing", async () => {
    await store.change({ set: { "connections.jira.projects": ["SHOP", "WEB"], "connections.azureDevOps.projects": ["Phoenix", "Griffin"] } });
    await settled();
    expect(await readFound(db)).toEqual({ mapping: { jira: jiraFound, azureDevOps: adoFound }, me: { jira: "sanne@example.com", azureDevOps: "daan@example.com" } });

    await store.change({ set: { "connections.azureDevOps.organization": "another" } });
    await settled();
    expect(await readFound(db)).toEqual({ mapping: { jira: jiraFound }, me: { jira: "sanne@example.com" } });
    expect(store.state().values["connections.azureDevOps.me"]).toBeUndefined();
    expect(store.state().values["connections.jira.me"]).toBe("sanne@example.com");
  });

  it("keeps what I chose myself: only what was found is forgotten", async () => {
    await store.change({ set: { "mapping.jira.sprintField": "customfield_10099" } });
    await store.change({ set: { "connections.jira.address": "https://another.atlassian.net" } });
    await settled();
    expect(store.state().values["mapping.jira.sprintField"]).toBe("customfield_10099");
    expect(store.state().values["mapping.jira.storyPointsField"]).toBeUndefined();
  });
});

describe("what the worker found in a tool", () => {
  it("becomes the layer under the file when the store is told, with the writers built again and no read started", async () => {
    const { refound } = await follow();
    await store.change({ set: jira });
    await settled();
    [asked, events] = [[], []];

    await saveMappingFound(db, { jira: jiraFound }, NOW);
    await saveDetectedMe(db, "jira", "sanne@example.com", NOW);
    // Kept in the database only: the settings in use don't know yet.
    expect(store.state().values["mapping.jira.storyPointsField"]).toBeUndefined();
    await refound();
    await settled();
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.sprintField": "customfield_10020", "connections.jira.me": "sanne@example.com" });
    // The worker found it on its way to a read, so none is started; the writers go by the new fields.
    expect(asked).toEqual(["writers"]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("changes nothing where I chose a field myself, and then nothing follows", async () => {
    const { refound } = await follow();
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10021", "mapping.jira.kinds": { Bug: "bug" } } });
    await settled();
    asked = [];
    await saveMappingFound(db, { jira: { ...jiraFound, rank: [], startDate: [] } }, NOW);
    await refound();
    await settled();
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10021" });
    expect(asked).toEqual([]);
  });
});

describe("a secret that changed", () => {
  it("has what the settings that name it would have follow: a tool's token is built with and read with", async () => {
    const { changed } = await follow();
    await changed(["connections"]);
    expect(asked).toEqual(["writers", "run poll"]);
    // A model's key: its clients are built again where they're used, not here, and nothing runs while duplicate detection is off.
    asked = [];
    await changed(["ai"]);
    expect(asked).toEqual([]);
    await changed(["connections", "ai"]);
    expect(asked).toEqual(["writers", "run poll"]);
    // On, a key that was saved or replaced is tried at once: the embeddings job runs with it.
    asked = [];
    await store.change({ set: { "ai.duplicates.enabled": true } });
    await settled();
    // That change of a setting is one the windows heard of; the secret's isn't.
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
    events = [];
    asked = [];
    await changed(["ai"]);
    expect(asked).toEqual(["run embeddings"]);
    // The secrets' route tells the windows itself.
    await settled();
    expect(events).toEqual([]);
  });
});

describe("when something that follows fails", () => {
  it("the rest still follows: a build of the writers that fails doesn't keep the read or the windows waiting", async () => {
    const { followed } = await follow();
    building = async () => Promise.reject(new Error("no mapping yet"));
    await store.change({ set: { ...jira, "jobs.fullSync.at": "04:00" } });
    await expect(followed()).resolves.toBeUndefined();
    expect(asked).toEqual(["writers", "run poll"]);
    expect(scheduled).toHaveLength(1);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("a queue that can't be reached doesn't either, and the next change follows again", async () => {
    const { followed, changed } = await follow();
    queueDown = true;
    await store.change({ set: { ...jira, "jobs.fullSync.at": "04:00" } });
    await expect(followed()).resolves.toBeUndefined();
    await expect(changed(["connections"])).resolves.toBeUndefined();
    expect(asked).toEqual(["writers", "writers"]);
    expect(scheduled).toEqual([]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);

    queueDown = false;
    await store.change({ set: { "jobs.fullSync.at": "05:00" } });
    await settled();
    expect(scheduled.map((one) => one.schedules.full.at)).toEqual(["05:00"]);
  });

  it("works without writers and without a queue: the windows are told all the same", async () => {
    following = await followSettings({ db, store, timeZone: TIME_ZONE });
    await store.change({ set: { ...jira, "jobs.fullSync.at": "04:00" } });
    await settled();
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });
});
