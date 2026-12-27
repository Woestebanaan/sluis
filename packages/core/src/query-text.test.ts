import { describe, expect, it } from "vitest";
import { compileQuery, matchesQuery, UNASSIGNED } from "./query";
import { agentQueryOf, queryOfAgent } from "./agent";
import { screenNote } from "./chat";
import { conditionsFromText, parseQueryText, printQueryText, QueryTextError, type QueryNames } from "./query-text";
import { sampleItems } from "./sample";
import type { Query, Where } from "./schemas";

const names: QueryNames = {
  projects: ["SHOP", "Phoenix"],
  people: [
    { id: "sanne@example.com", name: "Sanne de Vries" },
    { id: "daan@example.com", name: "Daan Bakker" },
    { id: "ado-daan", name: "Daan Bakker" },
    { id: "priya@example.com", name: "Priya Nair" },
    { id: "p2", name: "Priya Nairobi" },
  ],
  sprints: [
    { id: "ado:azureDevOps/Phoenix\\Sprint 12", name: "Sprint 12" },
    { id: "jira:jira/sprint:30", name: "Sprint 12" },
    { id: "jira:jira/sprint:31", name: "Sprint 13" },
  ],
  me: ["sanne@example.com"],
};
/** Two Jira sites and an Azure DevOps organization, each with what it's called. */
const withConnections: QueryNames = {
  ...names,
  connections: [
    { name: "jira", tool: "jira", title: "Jira" },
    { name: "work", tool: "jira", title: "Work site" },
    { name: "azureDevOps", tool: "azure-devops", title: "Azure DevOps" },
  ],
};
const parse = (text: string) => parseQueryText(text, names);
const print = (query: Query) => printQueryText(query, names);
const problem = (text: string): QueryTextError => {
  try {
    parse(text);
  } catch (error) {
    if (error instanceof QueryTextError) return error;
    throw error;
  }
  throw new Error(`"${text}" parsed, and shouldn't have.`);
};

describe("parseQueryText", () => {
  it("reads nothing as no filters", () => {
    expect(parse("")).toEqual({});
    expect(parse("   ")).toEqual({});
  });

  it("puts what the filter bar's fields show into the flat fields", () => {
    expect(parse('project in (SHOP) and status in (todo, "in progress") and kind = bug')).toEqual({ projects: ["SHOP"], status: ["todo", "in_progress"], kinds: ["bug"] });
    expect(parse("tool = jira")).toEqual({ sources: ["jira"] });
    expect(parse("tool = GitHub")).toEqual({ sources: ["github"] });
    expect(() => parse("tool = gitlab")).toThrow(QueryTextError);
    expect(parse('tool = "Azure DevOps" and status = "To do"')).toEqual({ sources: ["azure-devops"], status: ["todo"] });
    expect(parse('text ~ "delivery date" and updated >= 2026-11-01')).toEqual({ text: "delivery date", updatedSince: "2026-11-01T00:00:00Z" });
    expect(parse("drafted = yes and planned = yes")).toEqual({ drafted: true, planned: true });
    // The Filter menu's Possible duplicates: Only and Hide.
    expect(parse("duplicates = yes")).toEqual({ duplicates: true });
    expect(parse("duplicates = no and kind = bug")).toEqual({ duplicates: false, kinds: ["bug"] });
    expect(parse("duplicates != yes")).toEqual({ duplicates: false });
    // Inside an "or" it stays a condition.
    expect(parse("duplicates = yes or blocked = yes")).toEqual({ where: { or: [{ field: "duplicates", is: true }, { field: "blocked", is: true }] } });
    expect(print({ duplicates: true })).toBe("duplicates = yes");
    expect(print({ kinds: ["bug"], duplicates: false })).toBe("kind = bug and duplicates = no");
  });

  it("knows people and sprints by name, and me", () => {
    expect(parse("assignee = me")).toEqual({ assigneeIds: ["sanne@example.com"] });
    expect(parse('assignee = "Priya Nair"')).toEqual({ assigneeIds: ["priya@example.com"] });
    // Part of one name is enough; the same name in both tools is one person.
    expect(parse("assignee = sanne")).toEqual({ assigneeIds: ["sanne@example.com"] });
    expect(parse('assignee in ("Daan Bakker", me)')).toEqual({ assigneeIds: ["daan@example.com", "ado-daan", "sanne@example.com"] });
    expect(parse('sprint = "Sprint 13"')).toEqual({ sprintIds: ["jira:jira/sprint:31"] });
    expect(parse('sprint = "Sprint 12"')).toEqual({ sprintIds: ["ado:azureDevOps/Phoenix\\Sprint 12", "jira:jira/sprint:30"] });
    expect(parse("assignee = priya@example.com")).toEqual({ assigneeIds: ["priya@example.com"] });
  });

  it("reads no assignee and no tags as the filter bar keeps them", () => {
    expect(parse("assignee is empty")).toEqual({ assigneeIds: [UNASSIGNED] });
    expect(parse("(assignee = me or assignee is empty)")).toEqual({ assigneeIds: ["sanne@example.com", UNASSIGNED] });
    expect(parse("tag is empty")).toEqual({ unlabeled: true });
    expect(parse("(tag in (ux, cart) or tag is empty)")).toEqual({ labels: ["ux", "cart"], unlabeled: true });
    expect(parse("tag = ux and tag = cart")).toEqual({ labels: ["ux", "cart"], labelsMatch: "all" });
    expect(parse('tag = "tech debt"')).toEqual({ labels: ["tech debt"] });
  });

  it("keeps what the filter bar's fields can't show as conditions, and takes each flat field once", () => {
    expect(parse("status = todo and (assignee = me or tag = urgent)")).toEqual({
      status: ["todo"],
      where: { or: [{ field: "assignee", in: ["sanne@example.com"] }, { field: "tag", in: ["urgent"] }] },
    });
    expect(parse("kind != bug")).toEqual({ where: { not: { field: "kind", in: ["bug"] } } });
    expect(parse("kind not in (bug, task) and sprint is not empty")).toEqual({
      where: { and: [{ not: { field: "kind", in: ["bug", "task"] } }, { not: { field: "sprint", empty: true } }] },
    });
    expect(parse("kind = bug and kind = task")).toEqual({ kinds: ["bug"], where: { field: "kind", in: ["task"] } });
    expect(parse("parent = SHOP-1 or id in (#1207, shop-14)")).toEqual({ where: { or: [{ field: "parent", in: ["jira:jira/SHOP-1"] }, { field: "id", in: ["ado:azureDevOps/1207", "jira:jira/SHOP-14"] }] } });
    expect(parse('text !~ "checkout" and updated < 2026-02-01 and planned = no')).toEqual({
      where: { and: [{ not: { field: "text", has: "checkout" } }, { field: "updated", before: "2026-02-01T00:00:00Z" }, { not: { field: "planned", is: true } }] },
    });
  });

  it("reads start and end as days to compare with, by the names the tools give them too", () => {
    expect(parse("end < 2026-12-05")).toEqual({ where: { field: "end", compare: "<", day: "2026-12-05" } });
    expect(parse("status in (todo, in_progress) and endDate <= 2026-12-04")).toEqual({ status: ["todo", "in_progress"], where: { field: "end", compare: "<=", day: "2026-12-04" } });
    expect(parse("start >= 2026-12-01 and due > 2026-12-31")).toEqual({ where: { and: [{ field: "start", compare: ">=", day: "2026-12-01" }, { field: "end", compare: ">", day: "2026-12-31" }] } });
    expect(parse("end != 2026-12-05 or start is empty")).toEqual({ where: { or: [{ not: { field: "end", compare: "=", day: "2026-12-05" } }, { field: "start", empty: true }] } });
    expect(parse("end is not empty")).toEqual({ where: { not: { field: "end", empty: true } } });
    // A moment is the day it's written on.
    expect(parse("end < 2026-12-05T00:00:00Z")).toEqual({ where: { field: "end", compare: "<", day: "2026-12-05" } });
    expect(() => parse("end < today")).toThrow(/"today" isn't a day\. Write one such as 2026-11-01\./);
    expect(() => parse("end < 2026-02-30")).toThrow(/isn't a day/);
    expect(() => parse("end ~ 2026")).toThrow(/Write end < 2026-11-01 \(also <=, =, >=, >\), or end is empty\./);
    expect(() => parse("end in (2026-12-05)")).toThrow(/end doesn't take a list/);
  });

  it("reads blocked and blocking as yes or no, which no field of the filter bar shows", () => {
    expect(parse("blocked = yes")).toEqual({ where: { field: "blocked", is: true } });
    expect(parse("status = todo and blocked = true")).toEqual({ status: ["todo"], where: { field: "blocked", is: true } });
    expect(parse("blocking = yes and blocked != yes")).toEqual({ where: { and: [{ field: "blocking", is: true }, { not: { field: "blocked", is: true } }] } });
    expect(() => parse("blocked is empty")).toThrow(/blocked always has a value/);
    expect(() => parse("blocked = maybe")).toThrow(/blocked is yes or no/);
    expect(() => parse("blocking > 2")).toThrow(/Write blocking = yes, or blocking = no/);
  });

  it("binds not before and, and and before or, and brackets decide otherwise", () => {
    const a: Where = { field: "kind", in: ["bug"] };
    const b: Where = { field: "tag", in: ["x"] };
    const c: Where = { field: "id", in: ["ado:azureDevOps/1"] };
    expect(parse("kind = bug or tag = x and id = 1").where).toEqual({ or: [a, { and: [b, c] }] });
    expect(parse("(kind = bug or tag = x) and id = 1").where).toEqual({ and: [{ or: [a, b] }, c] });
    expect(parse("not kind = bug or tag = x").where).toEqual({ or: [{ not: a }, b] });
    expect(parse("not (kind = bug or tag = x)").where).toEqual({ not: { or: [a, b] } });
    expect(parse("NOT (Kind = Bug OR Tag = x)").where).toEqual({ not: { or: [a, b] } });
  });

  it("reads the exceptions after also", () => {
    expect(parse("kind = bug also SHOP-14, children of #1207")).toEqual({ kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"], childrenOf: ["ado:azureDevOps/1207"] } });
    // A GitHub issue as GitHub writes it, or by its id in full (PLAN.md M34).
    expect(parse("id in (acme/shop#12, gh:acme/web.app#3)")).toEqual({ where: { field: "id", in: ["gh:acme/shop#12", "gh:acme/web.app#3"] } });
    expect(print(parse("parent = acme/shop#12"))).toBe("parent = acme/shop#12");
    expect(parse("also children of group:jira:bug, new:dft_1")).toEqual({ also: { ids: ["new:dft_1"], childrenOf: ["group:jira:bug"] } });
  });

  it("takes other names people write for the fields", () => {
    expect(parse("label = ux and key = SHOP-14 and source = jira")).toEqual({ labels: ["ux"], sources: ["jira"], where: { field: "id", in: ["jira:jira/SHOP-14"] } });
  });

  it("without names, keeps ids as they're written", () => {
    expect(parseQueryText("assignee = x@example.com and sprint = s1 and project = ANY")).toEqual({ assigneeIds: ["x@example.com"], sprintIds: ["s1"], projects: ["ANY"] });
  });

  it("reads a connection by its name or by what it's called, and writes its name (PLAN.md M40)", () => {
    const read = (text: string) => parseQueryText(text, withConnections);
    expect(read("connection = work and project = SHOP")).toEqual({ connections: ["work"], projects: ["SHOP"] });
    expect(read('connection in (JIRA, "work site")')).toEqual({ connections: ["jira", "work"] });
    expect(read("connections = azuredevops")).toEqual({ connections: ["azureDevOps"] });
    // The second condition on it, and "not", stay conditions.
    expect(read("connection = work and connection != jira")).toEqual({ connections: ["work"], where: { not: { field: "connection", in: ["jira"] } } });
    expect(printQueryText({ sources: ["jira"], connections: ["work", "jira"], projects: ["SHOP"] }, withConnections)).toBe("tool = jira and connection in (work, jira) and project = SHOP");
    // One that isn't there is answered with the ones that are; without any to check against, a name is taken as written.
    expect(() => read("connection = home")).toThrow(`There's no connection "home". The connections are: jira, work, azureDevOps.`);
    expect(parse("connection = other")).toEqual({ connections: ["other"] });
    // Every item is of a connection.
    expect(problem("connection is empty").message).toMatch(/^connection always has a value, so "is empty" doesn't fit it\./);
  });

  it("says what's wrong, where, and what to do", () => {
    expect(problem("priority = 1")).toMatchObject({ at: 0, message: expect.stringMatching(/^Unknown field "priority" at 1\. Fields: tool, connection, project, kind/) });
    expect(problem("kind = bug and").message).toMatch(/A condition is missing at the end/);
    expect(problem("kind = saga").message).toBe(`"saga" isn't a kind. It's one of: epic, feature, story, task, bug.`);
    // A value with a space needs quotes, and the list of values shows them.
    expect(problem("status = in progress")).toMatchObject({ at: 9, message: `"in" isn't a status. It's one of: "to do", "in progress", done, removed.` });
    expect(problem("tag = tech debt")).toMatchObject({ at: 11, message: expect.stringMatching(/Unexpected "debt" at 12\..*in quotes/) });
    expect(problem("project = NOPE").message).toBe(`There's no project "NOPE". The projects are: SHOP, Phoenix.`);
    expect(problem("assignee = priya").message).toMatch(/"priya" fits more than one person: Priya Nair, Priya Nairobi\. Write the whole name/);
    expect(problem("assignee = zed").message).toMatch(/No one is called "zed"/);
    expect(problem("sprint = 99").message).toMatch(/no sprint called "99"/);
    expect(problem("(kind = bug").message).toMatch(/The \( at 1 isn't closed/);
    // In brackets too, a second word where the ) should be is a value that needs quotes, as the agent's model once wrote it.
    expect(problem("(assignee is empty or tag = tech debt)").message).toBe('Unexpected "debt" at 34. Join conditions with "and" or "or", and put a value with spaces in quotes.');
    expect(problem("kind = bug)").message).toMatch(/The \) at 11 has no \( before it/);
    expect(problem('tag = "ux').message).toMatch(/quote at 7 isn't closed/);
    expect(problem("kind in bug").message).toMatch(/After "in" come the values in brackets: kind in \(a, b\)/);
    expect(problem("kind is empty").message).toMatch(/kind always has a value/);
    expect(problem("updated >= yesterday").message).toMatch(/isn't a date\. Write a day such as 2026-11-01/);
    expect(problem("updated = 2026-11-01").message).toMatch(/Write updated >= 2026-11-01/);
    expect(problem("id = banana").message).toMatch(/isn't an item's id\. An id looks like SHOP-14 or #1207/);
    expect(problem("kind").message).toMatch(/After kind comes what to compare it with/);
    expect(problem("also children SHOP-1").message).toMatch(/After "children" comes "of"/);
    expect(parseQueryTextProblemWithoutMe()).toMatch(/I don't know which person you are/);
    expect(problem(`not not not not not kind = bug`).message).toMatch(/at most 50 conditions/);
  });
});

function parseQueryTextProblemWithoutMe(): string {
  try {
    parseQueryText("assignee = me", { people: names.people! });
  } catch (error) {
    return (error as Error).message;
  }
  return "";
}

describe("printQueryText", () => {
  it("writes the flat fields in the filter bar's order, by the names on screen", () => {
    expect(print({})).toBe("");
    expect(print({ status: ["todo", "in_progress"], sources: ["jira"], projects: ["SHOP"], kinds: ["bug"] })).toBe('tool = jira and project = SHOP and kind = bug and status in (todo, "in progress")');
    expect(print({ assigneeIds: ["sanne@example.com", "priya@example.com"], sprintIds: ["jira:jira/sprint:31"] })).toBe('assignee in (me, "Priya Nair") and sprint = "Sprint 13"');
    expect(print({ assigneeIds: [UNASSIGNED] })).toBe("assignee is empty");
    expect(print({ assigneeIds: ["priya@example.com", UNASSIGNED] })).toBe('assignee = "Priya Nair" or assignee is empty');
    expect(print({ kinds: ["bug"], assigneeIds: ["priya@example.com", UNASSIGNED] })).toBe('kind = bug and (assignee = "Priya Nair" or assignee is empty)');
    expect(print({ labels: ["ux", "tech debt"] })).toBe('tag in (ux, "tech debt")');
    expect(print({ labels: ["ux", "cart"], labelsMatch: "all" })).toBe("tag = ux and tag = cart");
    expect(print({ labels: ["ux"], unlabeled: true })).toBe("tag = ux or tag is empty");
    expect(print({ unlabeled: true, text: 'say "hi"', updatedSince: "2026-11-01T00:00:00Z", drafted: true })).toBe('tag is empty and text ~ "say \\"hi\\"" and updated >= 2026-11-01 and drafted = yes');
  });

  it("writes a name only when it reads back as the same ids", () => {
    // One of the two Daans, and one of the two sprints called Sprint 12: the id says which.
    expect(print({ assigneeIds: ["daan@example.com"] })).toBe("assignee = daan@example.com");
    expect(print({ assigneeIds: ["daan@example.com", "ado-daan"] })).toBe('assignee = "Daan Bakker"');
    expect(print({ sprintIds: ["jira:jira/sprint:30"] })).toBe("sprint = jira:jira/sprint:30");
    expect(print({ sprintIds: ["ado:azureDevOps/Phoenix\\Sprint 12", "jira:jira/sprint:30"] })).toBe('sprint = "Sprint 12"');
    expect(printQueryText({ assigneeIds: ["sanne@example.com"] })).toBe("assignee = sanne@example.com");
  });

  it("writes conditions with the brackets they need, and the exceptions last", () => {
    const mine: Where = { field: "assignee", in: ["sanne@example.com"] };
    const urgent: Where = { field: "tag", in: ["urgent"] };
    expect(print({ where: { or: [mine, urgent] } })).toBe("assignee = me or tag = urgent");
    expect(print({ status: ["todo"], where: { or: [mine, urgent] } })).toBe("status = todo and (assignee = me or tag = urgent)");
    expect(print({ where: { not: { or: [mine, urgent] } } })).toBe("not (assignee = me or tag = urgent)");
    expect(print({ where: { and: [{ not: { field: "kind", in: ["bug", "task"] } }, { not: { field: "sprint", empty: true } }, { not: { field: "text", has: "x" } }] } })).toBe(
      'kind not in (bug, task) and sprint is not empty and text !~ "x"',
    );
    expect(print({ where: { or: [{ field: "parent", in: ["jira:jira/SHOP-1"] }, { field: "id", in: ["ado:azureDevOps/1207", "jira:jira/SHOP-14"] }] } })).toBe("parent = SHOP-1 or id in (#1207, SHOP-14)");
    expect(print({ kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"], childrenOf: ["ado:azureDevOps/1207", "group:jira:bug"] } })).toBe("kind = bug also SHOP-14, children of #1207, children of group:jira:bug");
    expect(print({ also: { ids: ["jira:jira/SHOP-14"] } })).toBe("also SHOP-14");
    // The agent's neighborhood, the limit and Hide drafts aren't filters to type.
    expect(print({ around: { id: "jira:jira/SHOP-1", depth: 2 }, limit: 10, includeDrafts: false })).toBe("");
  });
});

describe("the text and the query, back and forth", () => {
  const mine: Where = { field: "assignee", in: ["sanne@example.com"] };
  const queries: Query[] = [
    {},
    { sources: ["jira", "azure-devops"], projects: ["SHOP"], kinds: ["story", "bug"], status: ["todo", "in_progress", "done", "removed"] },
    { sources: ["jira"], connections: ["work", "jira"], projects: ["SHOP"] },
    { connections: ["work"], where: { not: { field: "connection", in: ["azureDevOps"] } } },
    { assigneeIds: ["sanne@example.com", "daan@example.com", "ado-daan", UNASSIGNED], sprintIds: ["jira:jira/sprint:31", "jira:jira/sprint:30"] },
    { assigneeIds: [UNASSIGNED], labels: ["tech debt"], unlabeled: true },
    { labels: ["a", "b", "c"], labelsMatch: "all" },
    { labels: ["a", "b"], labelsMatch: "all", unlabeled: true },
    { labels: ["a b", 'q"uote', "and", "it's", "x,y", "(z)"] },
    { unlabeled: true, text: "delivery -date \"cart page\" or", updatedSince: "2026-11-01T09:30:00+01:00", drafted: true, planned: true },
    { where: { or: [mine, { field: "tag", in: ["urgent"] }] } },
    { status: ["todo"], where: { and: [{ or: [mine, { field: "tag", empty: true }] }, { not: { field: "kind", in: ["bug"] } }] } },
    { where: { not: { and: [{ field: "kind", in: ["bug"] }, { or: [{ field: "sprint", empty: true }, { not: { field: "tool", in: ["jira"] } }] }] } } },
    { where: { or: [{ and: [{ field: "kind", in: ["bug"] }, { field: "tag", in: ["x"] }] }, { field: "updated", before: "2026-02-01T00:00:00Z" }, { not: { field: "drafted", is: true } }] } },
    { kinds: ["bug"], status: ["done"], where: { and: [{ field: "kind", in: ["task"] }, { not: { not: { field: "planned", is: true } } }] } },
    { where: { field: "parent", empty: true }, also: { ids: ["jira:jira/SHOP-14", "ado:azureDevOps/1207", "new:dft_1"], childrenOf: ["jira:jira/SHOP-1", "group:azure-devops:story"] } },
    { labels: ["a"], text: "one", where: { and: [{ field: "tag", in: ["b", "c"] }, { not: { field: "updated", since: "2026-01-01T00:00:00Z" } }] } },
    { status: ["todo", "in_progress"], where: { or: [{ field: "blocked", is: true }, { and: [{ field: "blocking", is: true }, { not: { field: "blocked", is: true } }] }] } },
    { status: ["todo"], where: { or: [{ field: "end", compare: "<", day: "2026-12-05" }, { not: { field: "end", compare: "=", day: "2026-12-24" } }, { not: { field: "start", compare: ">=", day: "2026-11-01" } }, { field: "start", empty: true }] } },
  ];

  // Queries as the parser makes them: what a field of the filter bar can show is in its flat field.
  it("reads back what it wrote as the same query", () => {
    for (const query of queries) {
      const text = print(query);
      expect(parse(text), text).toEqual(query);
      expect(print(parse(text))).toBe(text);
    }
  });

  it("means the same for every sample item, however the conditions are spread over flat fields and where", () => {
    const texts = [
      'tag = ux and tag = cart and tag in ("tech debt", ux)',
      "kind = story and kind = story and not kind = bug",
      '(tag = payments or tag is empty) and (assignee = "Priya Nair" or assignee is empty) and (tag = refunds or tag is empty)',
      "status in (todo, done) and status = done and (parent is empty or kind = bug)",
      'text ~ "payment" and text ~ "refund" or id = SHOP-9',
    ];
    for (const text of texts) {
      const query = parse(text);
      const again = parse(print(query));
      expect(again, text).toEqual(query);
      const plan = compileQuery(query);
      // Written with every condition in `where`, it finds the same items.
      const flatless = compileQuery({ where: new_whereOf(text) });
      for (const item of sampleItems) expect(matchesQuery(item, plan), `${text}: ${item.id}`).toBe(matchesQuery(item, { ...flatless, status: plan.status }) && plan.status.includes(item.status));
    }
  });
});

/** The text as one `where`, nothing lifted: brackets around the whole keep it out of the flat fields. */
function new_whereOf(text: string): Where {
  const query = parseQueryText(`not not (${text})`, names);
  return query.where!;
}

describe("conditions for the agent's tools", () => {
  it("reads a where as conditions alone, none moved to a flat field", () => {
    expect(conditionsFromText("kind = bug and tag = ux", names)).toEqual({ and: [{ field: "kind", in: ["bug"] }, { field: "tag", in: ["ux"] }] });
    expect(conditionsFromText("  ", names)).toBeUndefined();
    expect(queryOfAgent({ kinds: ["story"], where: "assignee = me or tag = urgent", also: { ids: ["jira:jira/SHOP-14"] } }, names)).toEqual({
      kinds: ["story"],
      also: { ids: ["jira:jira/SHOP-14"] },
      where: { or: [{ field: "assignee", in: ["sanne@example.com"] }, { field: "tag", in: ["urgent"] }] },
    });
    expect(queryOfAgent({ kinds: ["story"], where: "" }, names)).toEqual({ kinds: ["story"] });
  });

  it("reads unassigned in quotes as the word, as the agent's model writes it, unless someone is called that", () => {
    const bare = conditionsFromText("assignee = unassigned", names);
    expect(bare).toEqual({ field: "assignee", in: [UNASSIGNED] });
    expect(conditionsFromText('assignee = "unassigned" or tag = ux', names)).toEqual({ or: [bare, { field: "tag", in: ["ux"] }] });
    expect(conditionsFromText("assignee in ('Nobody', me)", names)).toEqual({ field: "assignee", in: [UNASSIGNED, "sanne@example.com"] });
    const withOne = { ...names, people: [...(names.people ?? []), { id: "none@example.com", name: "None" }] };
    expect(conditionsFromText('assignee = "None"', withOne)).toEqual({ field: "assignee", in: ["none@example.com"] });
    expect(conditionsFromText("assignee = none", withOne)).toEqual(bare);
  });

  it("takes an id the names don't hold: a person who left, a sprint that's over", () => {
    expect(conditionsFromText("assignee = gone@example.com or sprint = jira:jira/sprint:2", names)).toEqual({ or: [{ field: "assignee", in: ["gone@example.com"] }, { field: "sprint", in: ["jira:jira/sprint:2"] }] });
  });

  it("keeps the backslash in a sprint's id, written once as the list of sprints shows it or twice as the text writes it", () => {
    const sprint = { field: "sprint", in: ["ado:azureDevOps/Phoenix\\Sprint 12"] };
    expect(conditionsFromText(String.raw`sprint = "ado:azureDevOps/Phoenix\Sprint 12"`, names)).toEqual(sprint);
    expect(conditionsFromText(String.raw`sprint = "ado:azureDevOps/Phoenix\\Sprint 12"`, names)).toEqual(sprint);
    // Before a quote, it still keeps the quote.
    expect(conditionsFromText(String.raw`tag = "say \"hi\"" or tag = 'it\'s'`, names)).toEqual({ or: [{ field: "tag", in: ['say "hi"'] }, { field: "tag", in: ["it's"] }] });
  });

  it("sends exceptions to their own field, and says what else is wrong", () => {
    expect(() => conditionsFromText("kind = bug also SHOP-14", names)).toThrow(/"also" doesn't go in where\. Put the items in the also field/);
    expect(() => queryOfAgent({ where: "mood = good" }, names)).toThrow(QueryTextError);
  });

  it("writes a query back the way the tools take it, for the note on what's on screen", () => {
    const query: Query = { kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"] }, where: { or: [{ field: "assignee", in: ["sanne@example.com"] }, { not: { field: "tag", in: ["tech debt"] } }] } };
    expect(agentQueryOf(query)).toEqual({ kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"] }, where: 'assignee = sanne@example.com or tag != "tech debt"' });
    // Read again with the names the api has, it's the same query.
    expect(queryOfAgent(agentQueryOf(query), names)).toEqual(query);
    expect(screenNote({ page: "graph", query })).toBe(`[On screen: the graph, filters {"kinds":["bug"],"also":{"ids":["jira:jira/SHOP-14"]},"where":"assignee = sanne@example.com or tag != \\"tech debt\\""}]`);
    expect(screenNote({ page: "list", query: { kinds: ["bug"] } })).toBe('[On screen: the list, filters {"kinds":["bug"]}]');
  });
});

describe("an item's id with several connections of its tool", () => {
  const both: QueryNames = { ...names, connections: [{ name: "jira", tool: "jira" }, { name: "work", tool: "jira" }, { name: "azureDevOps", tool: "azure-devops" }] };

  it("is asked for in each of them: what I typed is found whichever site it's on", () => {
    expect(parseQueryText("id = SHOP-14", both)).toEqual({ where: { field: "id", in: ["jira:jira/SHOP-14", "jira:work/SHOP-14"] } });
    expect(parseQueryText("parent = jira:SHOP-1 or id = #1207", both)).toEqual({
      where: { or: [{ field: "parent", in: ["jira:jira/SHOP-1", "jira:work/SHOP-1"] }, { field: "id", in: ["ado:azureDevOps/1207"] }] },
    });
    // One that says its connection is that one alone.
    expect(parseQueryText("id = jira:work/SHOP-14", both)).toEqual({ where: { field: "id", in: ["jira:work/SHOP-14"] } });
  });

  it("is printed once, as it was typed", () => {
    expect(printQueryText({ where: { field: "id", in: ["jira:jira/SHOP-14", "jira:work/SHOP-14"] } }, both)).toBe(printQueryText({ where: { field: "id", in: ["jira:jira/SHOP-14"] } }, both));
  });
});
