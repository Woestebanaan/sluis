import { describe, expect, it } from "vitest";
import { z } from "zod";
import { meansNothing, modelQuery, modelQuerySchema, said, showViewInputSchema, viewSpecFromInput } from "./agent";
import { queryProblem, QueryTextError } from "./query-text";

describe("what a model writes where it means nothing", () => {
  it("is nothing: empty text, the quote marks themselves, None and null", () => {
    for (const value of [undefined, null, "", "   ", '""', "''", "None", "none", "null", "NULL", "undefined", ' "" ']) expect(meansNothing(value), JSON.stringify(value)).toBe(true);
    for (const value of ["any", "nobody", "none of these", "null pointer", 0, false, [], {}]) expect(meansNothing(value), JSON.stringify(value)).toBe(false);
  });

  it("is left out of a field before the check, which still refuses a value that was meant", () => {
    const schema = z.strictObject({ match: said(z.enum(["any", "all"])), id: said(z.string().min(3)) });
    expect(schema.parse({ match: '""', id: "None" })).toEqual({});
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ match: "all", id: "jira:jira/SHOP-14" })).toEqual({ match: "all", id: "jira:jira/SHOP-14" });
    expect(schema.safeParse({ match: "every" }).success).toBe(false);
    expect(schema.safeParse({ id: "x" }).success).toBe(false);
  });

  it("stays out of the schema a model is shown: the field is the optional field it stands for", () => {
    const shown = z.toJSONSchema(z.strictObject({ match: said(z.enum(["any", "all"]).describe("Which.")), name: z.string() }), { io: "input" });
    expect(shown.required).toEqual(["name"]);
    expect(shown.properties?.match).toMatchObject({ type: "string", enum: ["any", "all"], description: "Which." });
  });
});

describe("the query as a model writes it", () => {
  // What the chat's model sent for "Which items are blocked?" on 2026-12-05, when the check refused it three times running.
  const sent = {
    sources: ["jira", "azure-devops"],
    projects: [],
    kinds: [],
    status: [],
    assigneeIds: [],
    sprintIds: [],
    labels: [],
    labelsMatch: '""',
    unlabeled: false,
    text: "blocked",
    around: { id: "", depth: 1, links: [] },
    includeDrafts: false,
    drafted: false,
    planned: false,
    limit: 50,
    also: { ids: [], childrenOf: [] },
    where: "",
  };

  it("takes a call with every field filled in, and keeps what was meant", () => {
    const parsed = modelQuerySchema.safeParse(sent);
    expect(parsed.error?.issues).toBeUndefined();
    expect(modelQuery(parsed.data!)).toEqual({ sources: ["jira", "azure-devops"], text: "blocked", includeDrafts: false, limit: 50 });
  });

  it("reads None and null as left out, also when nothing checked the input first", () => {
    expect(modelQuery({ text: "None", parentId: "null", where: '""', updatedSince: "None", labelsMatch: "" as never, around: { id: "None", depth: 1 } })).toEqual({});
    expect(modelQuerySchema.parse({ around: null, where: null, labelsMatch: "None", updatedSince: "" })).toEqual({});
  });

  it("takes a day where a moment is meant, and says what a date looks like otherwise", () => {
    expect(modelQuery(modelQuerySchema.parse({ updatedSince: "2026-11-28" }))).toEqual({ updatedSince: "2026-11-28T00:00:00Z" });
    expect(modelQuery(modelQuerySchema.parse({ updatedSince: "2026-11-28T09:30:00+01:00" }))).toEqual({ updatedSince: "2026-11-28T09:30:00+01:00" });
    // No zone said: UTC, as a model writes it after a day was (2026-12-05).
    expect(modelQuery(modelQuerySchema.parse({ updatedSince: " 2026-11-28T00:00:00 " }))).toEqual({ updatedSince: "2026-11-28T00:00:00Z" });
    expect(modelQuerySchema.safeParse({ updatedSince: "last week" }).error?.issues[0]).toMatchObject({ path: ["updatedSince"], message: expect.stringMatching(/a day such as 2026-11-01/) });
  });

  it("keeps a neighborhood that has an item in the middle, and a where as it was written", () => {
    const query = modelQuery(modelQuerySchema.parse({ around: { id: "jira:jira/SHOP-14", depth: 2, links: ["blocks"] }, where: " blocked = yes " }));
    expect(query).toEqual({ around: { id: "jira:jira/SHOP-14", depth: 2, links: ["blocks"] }, where: "blocked = yes" });
  });

  it("shows a model no field as required, and tag matching as any or all", () => {
    const shown = z.toJSONSchema(modelQuerySchema, { io: "input" });
    expect(shown.required ?? []).toEqual([]);
    expect(shown.properties?.labelsMatch).toMatchObject({ enum: ["any", "all"] });
    expect(JSON.stringify(shown.properties?.where)).toContain("blocked = yes");
  });
});

describe("show_view's input", () => {
  it("opens no item's details when the model wrote None for it", () => {
    const input = showViewInputSchema.parse({ view: "plan", query: {}, focus: "None", groupBy: "None", columns: [], sort: [], criticalPath: true });
    expect(input.focus).toBeUndefined();
    expect(viewSpecFromInput(input)).toEqual({ view: "plan", query: {}, criticalPath: true });
    // And when nothing checked the input first.
    expect(viewSpecFromInput({ view: "list", focus: "None", groupBy: "null" })).toEqual({ view: "list", query: {} });
  });

  it("reads a view's connections as the names they are, by name or by what each is called (PLAN.md M40)", () => {
    const names = { connections: [{ name: "jira", tool: "jira" as const, title: "Jira" }, { name: "work", tool: "jira" as const, title: "Work site" }] };
    expect(viewSpecFromInput({ view: "list", query: { connections: ["WORK", "work site"], projects: ["SHOP"] } }, names)).toEqual({ view: "list", query: { connections: ["work"], projects: ["SHOP"] } });
    // Nothing said is no filter, and without connections to check against a name is taken as written.
    expect(viewSpecFromInput({ view: "list", query: { connections: ["", "None"] } }, names)).toEqual({ view: "list", query: {} });
    expect(viewSpecFromInput({ view: "list", query: { connections: ["other"] } })).toEqual({ view: "list", query: { connections: ["other"] } });
    let problem: unknown;
    try {
      viewSpecFromInput({ view: "list", query: { connections: ["home"] } }, names);
    } catch (error) {
      problem = error;
    }
    expect(problem).toBeInstanceOf(QueryTextError);
    expect(queryProblem(problem as QueryTextError)).toBe(`That connections isn't right: There's no connection "home". The connections are: jira, work.`);
    // A where's own problem is still the where's.
    expect(queryProblem(new QueryTextError("Unknown field.", 0))).toBe("That where isn't right: Unknown field.");
  });

  it("takes a query the way a search does: blocked items, by a where the query line reads too", () => {
    const input = showViewInputSchema.parse({ view: "list", query: { status: ["todo", "in_progress"], labelsMatch: '""', where: "blocked = yes" } });
    expect(viewSpecFromInput(input)).toEqual({ view: "list", query: { status: ["todo", "in_progress"], where: { field: "blocked", is: true } } });
  });
});
