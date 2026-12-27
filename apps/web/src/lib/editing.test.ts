/**
 * What the edit forms know of an item's own connection (PLAN.md M40, "Several connections of
 * one tool"): whether the app can change it, and its project's types and states, where two
 * connections of a tool each have a project of one key.
 */
import type { Meta } from "@planner/core";
import { describe, expect, it } from "vitest";
import { assignablePeople, canWrite, hierarchyOptions, NOT_WRITABLE, sprintsFor, statesOf, typesOf } from "./editing";

const type = (name: string, ...states: string[]) => ({ name, kind: "story" as const, states: states.map((state) => ({ name: state, category: "todo" as const })) });
const project = (source: "jira" | "github", connection: string, key: string, ...types: ReturnType<typeof type>[]) => ({ source, connection, key, types, lastPollAt: null, lastFullAt: null, lastError: null });
const connection = (name: string, tool: "jira" | "github", writable: boolean) => ({ name, tool, title: name, writable, tokenExpiry: null });

const meta = {
  projects: [
    project("jira", "jira", "SHOP", type("Story", "To Do", "Done")),
    project("jira", "work", "SHOP", type("Story", "Open", "Closed"), type("Incident", "Open")),
    project("jira", "work", "OPS", type("Task", "Open")),
    project("github", "github", "acme/1"),
    project("github", "mine", "acme/1"),
  ],
  connections: [connection("jira", "jira", false), connection("work", "jira", true), connection("github", "github", false), connection("mine", "github", true)],
  people: [
    { id: "sanne@example.com", name: "Sanne", tools: ["jira", "github"], connections: ["jira", "work", "mine"] },
    { id: "daan@example.com", name: "Daan", tools: ["jira"], connections: ["work"] },
    { id: "old@example.com", name: "Seen before connections were kept", tools: ["jira"] },
  ],
  sprints: [
    { id: "jira:jira/37", source: "jira", name: "Sprint 37", start: null, end: null, state: "active" },
    { id: "jira:work/5", source: "jira", name: "Sprint 5", start: null, end: null, state: "active" },
  ],
} as unknown as Meta;

const item = (id: string, system: "jira" | "github", projectKey: string, of?: string) => ({ id, source: { system, project: projectKey, ...(of === undefined ? {} : { connection: of }) } });

describe("whether the app can change an item", () => {
  it("goes by the item's own connection: another one's write token changes nothing of it", () => {
    expect(canWrite(meta, item("jira:work/SHOP-14", "jira", "SHOP", "work"))).toBe(true);
    expect(canWrite(meta, item("jira:jira/SHOP-14", "jira", "SHOP", "jira"))).toBe(false);
    // Its id says it where the item doesn't.
    expect(canWrite(meta, item("jira:work/SHOP-14", "jira", "SHOP"))).toBe(true);
    expect(canWrite(meta, item("jira:jira/SHOP-14", "jira", "SHOP"))).toBe(false);
  });

  it("goes by a draft item's project where its id says nothing", () => {
    expect(canWrite(meta, item("new:1", "jira", "OPS"))).toBe(true);
    expect(canWrite(meta, item("new:1", "jira", "SHOP", "jira"))).toBe(false);
    expect(canWrite(meta, item("new:1", "jira", "SHOP", "work"))).toBe(true);
  });

  it("takes any of the tool's connections that can write for a GitHub issue, which is the same whoever's token changes it", () => {
    expect(canWrite(meta, item("gh:acme/shop#12", "github", "acme/1", "github"))).toBe(true);
    expect(canWrite({ ...meta, connections: meta.connections.filter((one) => one.name !== "mine") }, item("gh:acme/shop#12", "github", "acme/1", "github"))).toBe(false);
  });

  it("is no while the app doesn't know its connections yet", () => {
    expect(canWrite(undefined, item("jira:work/SHOP-14", "jira", "SHOP", "work"))).toBe(false);
  });

  it("is said with the connection it's of where its tool has several, and by the tool alone where it has one", () => {
    expect(NOT_WRITABLE(meta, item("jira:jira/SHOP-14", "jira", "SHOP", "jira"))).toBe("The app can't change the Jira items of jira yet: it has no write token for that connection. Add one in Settings, under Connections.");
    const one = { ...meta, connections: meta.connections.filter((each) => each.name !== "work") } as Meta;
    expect(NOT_WRITABLE(one, item("jira:jira/SHOP-14", "jira", "SHOP", "jira"))).toBe("The app can't change Jira items yet: it has no write token for Jira. Add one in Settings, under Connections.");
    // A GitHub issue is anyone's to change who has a token, so no connection is named.
    expect(NOT_WRITABLE(meta, item("gh:acme/shop#12", "github", "acme/1", "github"))).toBe("The app can't change GitHub items yet: it has no write token for GitHub. Add one in Settings, under Connections.");
  });
});

describe("a project's types and states", () => {
  it("are those of the connection the item is of, for a key two connections have", () => {
    expect(typesOf(meta, { system: "jira", project: "SHOP", connection: "work" }).map((one) => one.name)).toEqual(["Story", "Incident"]);
    expect(typesOf(meta, { system: "jira", project: "SHOP", connection: "jira" }).map((one) => one.name)).toEqual(["Story"]);
    expect(statesOf(meta, { system: "jira", project: "SHOP", connection: "work" }, "Story").map((state) => state.name)).toEqual(["Open", "Closed"]);
    expect(statesOf(meta, { system: "jira", project: "SHOP", connection: "jira" }, "Story").map((state) => state.name)).toEqual(["To Do", "Done"]);
  });

  it("are the project's of that key where no connection is said, and none for one that isn't read", () => {
    expect(typesOf(meta, { system: "jira", project: "OPS" }).map((one) => one.name)).toEqual(["Task"]);
    expect(typesOf(meta, { system: "jira", project: "NOPE" })).toEqual([]);
    expect(statesOf(meta, { system: "jira", project: "OPS" }, "Epic")).toEqual([]);
  });
});

describe("whom and which sprint an item can get", () => {
  const names = (of: Parameters<typeof assignablePeople>[1]) => assignablePeople(meta, of).map((person) => person.name);

  it("are the people its own connection knows: another site's aren't this one's", () => {
    expect(names({ system: "jira", project: "SHOP", connection: "work" })).toEqual(["Sanne", "Daan", "Seen before connections were kept"]);
    expect(names({ system: "jira", project: "SHOP", connection: "jira" })).toEqual(["Sanne", "Seen before connections were kept"]);
    // GitHub's people are the same whoever reads them.
    expect(names({ system: "github", project: "acme/1", connection: "github" })).toEqual(["Sanne"]);
  });

  it("are the sprints of its own connection", () => {
    expect(sprintsFor(meta, { system: "jira", project: "SHOP", connection: "work" }).map((sprint) => sprint.name)).toEqual(["Sprint 5"]);
    expect(sprintsFor(meta, { system: "jira", project: "SHOP", connection: "jira" }).map((sprint) => sprint.name)).toEqual(["Sprint 37"]);
    expect(sprintsFor(meta, { system: "jira", project: "OPS" }).map((sprint) => sprint.name)).toEqual(["Sprint 5"]);
  });
});

describe("whether a project has a Feature level", () => {
  it("is asked of the item's own connection, for a key two connections have", () => {
    const feature = { name: "Feature", kind: "feature" as const, states: [] };
    const story = { name: "Story", kind: "story" as const, states: [] };
    const withBoth = { ...meta, projects: [project("jira", "jira", "SHOP", story as never), project("jira", "work", "SHOP", story as never, feature as never)] } as unknown as Meta;
    const { hasFeatures } = hierarchyOptions(withBoth);
    expect(hasFeatures?.({ system: "jira", project: "SHOP", connection: "work" })).toBe(true);
    expect(hasFeatures?.({ system: "jira", project: "SHOP", connection: "jira" })).toBe(false);
    expect(hasFeatures?.({ system: "jira", project: "NOPE" })).toBe(false);
  });
});

