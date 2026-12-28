import { describe, expect, it } from "vitest";
import { FIELD_NAMES } from "./drafts/field-edit";
import {
  alreadyHas,
  fieldPressMessage,
  fieldPressPrompt,
  fieldPressRequestSchema,
  fieldShownNow,
  fieldTakes,
  isSuggestedField,
  itemSprintWords,
  modelFieldAnswerSchema,
  shortReason,
  suggestionOf,
  type SuggestedField,
  type SuggestionFacts,
} from "./field-suggestions";
import type { TagInUse } from "./labels";
import { sampleItems } from "./sample";
import type { WorkItem } from "./schemas";
import type { Meta } from "./sync";

const item = (id: string): WorkItem => {
  const found = sampleItems.find((one) => one.id === id);
  if (!found) throw new Error(`No sample item ${id}.`);
  return found;
};

const states = (names: [string, "todo" | "in_progress" | "done"][]) => names.map(([name, category]) => ({ name, category }));
const JIRA_STATES = states([
  ["To Do", "todo"],
  ["In Progress", "in_progress"],
  ["In Review", "in_progress"],
  ["Done", "done"],
]);
const ADO_STATES = states([
  ["New", "todo"],
  ["Active", "in_progress"],
  ["Closed", "done"],
]);

const meta: Pick<Meta, "projects" | "sprints" | "people"> = {
  projects: [
    {
      source: "jira",
      connection: "jira",
      key: "SHOP",
      types: [
        { name: "Epic", kind: "epic", states: JIRA_STATES },
        { name: "Story", kind: "story", states: JIRA_STATES },
        { name: "Bug", kind: "bug", states: states([["Open", "todo"], ["Fixing", "in_progress"], ["Done", "done"]]) },
      ],
      lastPollAt: null,
      lastFullAt: null,
      lastError: null,
    },
    {
      source: "azure-devops",
      connection: "azureDevOps",
      key: "Phoenix",
      types: [
        { name: "Epic", kind: "epic", states: ADO_STATES },
        { name: "Feature", kind: "feature", states: ADO_STATES },
        { name: "User Story", kind: "story", states: [...ADO_STATES, { name: "Removed", category: "removed" }] },
      ],
      lastPollAt: null,
      lastFullAt: null,
      lastError: null,
    },
  ],
  sprints: [
    { id: "jira:jira/36", source: "jira", name: "Sprint 36", start: null, end: null, state: "closed" },
    { id: "jira:jira/37", source: "jira", name: "Sprint 37", start: "2026-02-02T00:00:00.000Z", end: "2026-02-13T00:00:00.000Z", state: "active" },
    { id: "jira:jira/38", source: "jira", name: "Sprint 38", start: null, end: null, state: "future" },
    { id: "ado:azureDevOps/Phoenix\\Sprint 12", source: "azure-devops", name: "Sprint 12", start: null, end: null, state: "active" },
    { id: "ado:azureDevOps/Other\\Sprint 1", source: "azure-devops", name: "Sprint 1", start: null, end: null, state: "active" },
  ],
  people: [
    { id: "sanne@example.com", name: "Sanne de Vries", tools: ["jira", "azure-devops"] },
    { id: "daan@example.com", name: "Daan Bakker", tools: ["jira"] },
    { id: "priya@example.com", name: "Priya Nair", tools: ["azure-devops"] },
  ],
};

const tag = (name: string, source: TagInUse["source"], project: string, items: number): TagInUse => ({ name, source, project, items, openItems: items });
const tags = [tag("payments", "azure-devops", "Phoenix", 4), tag("ux", "jira", "SHOP", 2), tag("Tech-Debt", "jira", "SHOP", 2), tag("cart", "jira", "SHOP", 1), tag("urgent", "jira", "OTHER", 1)];

const story = item("jira:jira/SHOP-14");
const facts = (of: WorkItem = story, more: Partial<SuggestionFacts> = {}): SuggestionFacts => ({ item: of, meta, tags, ...more });
const values = (field: SuggestedField, of?: WorkItem) => {
  const takes = fieldTakes(field, facts(of));
  return takes.kind === "choice" ? takes.options.map((option) => option.value) : [];
};

describe("the fields whose agent suggests a value", () => {
  it("are every field but the two its agent writes", () => {
    expect(FIELD_NAMES.filter((field) => !isSuggestedField(field))).toEqual(["title", "description"]);
  });
});

describe("what a field takes for an item", () => {
  it("is a type of its project, and a state of its type", () => {
    expect(values("type")).toEqual(["Epic", "Story", "Bug"]);
    expect(values("state")).toEqual(["To Do", "In Progress", "In Review", "Done"]);
    // A state that means the item was removed isn't one to choose.
    expect(values("state", item("ado:azureDevOps/1207"))).toEqual(["New", "Active", "Closed"]);
  });

  it("is a person its tool can assign, or nobody", () => {
    expect(fieldTakes("assigneeId", facts())).toEqual({
      kind: "choice",
      options: [
        { value: "sanne@example.com", label: "Sanne de Vries" },
        { value: "daan@example.com", label: "Daan Bakker" },
      ],
      none: "nobody",
    });
    expect(values("assigneeId", item("ado:azureDevOps/1207"))).toEqual(["sanne@example.com", "priya@example.com"]);
  });

  it("is one of the four priorities, by their words", () => {
    expect(values("priority")).toEqual(["Critical", "High", "Medium", "Low"]);
  });

  it("is a sprint of its tool that runs or is still to come, and for Azure DevOps of its project, or none", () => {
    expect(fieldTakes("sprintId", facts())).toEqual({
      kind: "choice",
      options: [
        { value: "jira:jira/37", label: "Sprint 37 (runs now, 2026-02-02 to 2026-02-13)" },
        { value: "jira:jira/38", label: "Sprint 38" },
      ],
      none: "none",
    });
    expect(values("sprintId", item("ado:azureDevOps/1207"))).toEqual(["ado:azureDevOps/Phoenix\\Sprint 12"]);
    // The sprint it's in stays a choice once it's finished.
    expect(values("sprintId", { ...story, sprint: { id: "jira:jira/36", name: "Sprint 36" } })).toEqual(["jira:jira/36", "jira:jira/37", "jira:jira/38"]);
  });

  it("are the sprints of the item's own connection, and its project's Feature level, where its tool has two (PLAN.md M40)", () => {
    const atWork = { id: "jira:work/5", source: "jira" as const, name: "Sprint 5", start: null, end: null, state: "active" as const };
    const withFeature = { ...meta.projects[0]!, connection: "work", types: [...meta.projects[0]!.types, { name: "Feature", kind: "feature" as const, states: JIRA_STATES }] };
    const two = { ...meta, sprints: [...meta.sprints, atWork], projects: [...meta.projects, withFeature] };
    const there: WorkItem = { ...story, id: "jira:work/SHOP-14", source: { ...story.source, connection: "work" } };
    const choices = (of: WorkItem) => {
      const takes = fieldTakes("sprintId", facts(of, { meta: two }));
      return takes.kind === "choice" ? takes.options.map((option) => option.value) : [];
    };
    expect(choices(there)).toEqual(["jira:work/5"]);
    expect(choices(story)).not.toContain("jira:work/5");
    // A story goes under a feature where its own project has that level, and under an epic where it hasn't.
    const epic = { ...story, id: "jira:work/SHOP-1", kind: "epic" as const, source: { ...there.source, type: "Epic" } };
    expect(suggestionOf("parentId", epic.id, facts(there, { meta: two, parent: epic }))).toMatchObject({ ok: false });
    expect(suggestionOf("parentId", "jira:jira/SHOP-1", facts(story, { meta: two, parent: { ...epic, id: "jira:jira/SHOP-1", source: { ...story.source, type: "Epic" } } }))).toMatchObject({ ok: true });
  });

  it("is the tags in use where it is, its own project's first", () => {
    expect(fieldTakes("labels", facts())).toEqual({ kind: "tags", inUse: ["ux", "Tech-Debt", "cart", "urgent"] });
  });

  it("is a number, a day, or an item of a kind it may sit under", () => {
    expect(fieldTakes("points", facts())).toEqual({ kind: "number" });
    expect(fieldTakes("startDate", facts())).toEqual({ kind: "day" });
    expect(fieldTakes("endDate", facts())).toEqual({ kind: "day" });
    expect(fieldTakes("parentId", facts())).toEqual({ kind: "item", kinds: ["epic"] });
    // Where the project has Features, a story goes under one.
    expect(fieldTakes("parentId", facts(item("ado:azureDevOps/1207")))).toEqual({ kind: "item", kinds: ["feature"] });
    expect(fieldTakes("parentId", facts(item("jira:jira/SHOP-1")))).toEqual({ kind: "item", kinds: [] });
  });

  it("says what the field has now, in words", () => {
    expect(fieldShownNow("priority", facts())).toBe("Medium");
    expect(fieldShownNow("assigneeId", facts())).toBe("Sanne de Vries");
    expect(fieldShownNow("labels", facts())).toBe("cart, ux");
    expect(fieldShownNow("sprintId", facts())).toBe("none");
    expect(fieldShownNow("points", facts())).toBe("none");
    expect(fieldShownNow("parentId", facts())).toBe("jira:jira/SHOP-1");
  });
});

describe("the form of the model's answer", () => {
  const answer = (value: unknown, more: object = {}) => ({ answer: "value", reason: "It says so.", question: null, value, ...more });

  it("takes a value from the list, and nothing outside it", () => {
    const form = modelFieldAnswerSchema(fieldTakes("priority", facts()));
    expect(form.safeParse(answer("High")).success).toBe(true);
    expect(form.safeParse(answer("Urgent")).success).toBe(false);
    expect(form.safeParse({ answer: "question", reason: null, question: "Which one?", value: null }).success).toBe(true);
    expect(form.safeParse({ answer: "nothing", reason: "It fits.", question: null, value: null }).success).toBe(true);
    expect(form.safeParse({ answer: "maybe", reason: null, question: null, value: null }).success).toBe(false);
  });

  it("takes the word for no value where the field can be empty", () => {
    expect(modelFieldAnswerSchema(fieldTakes("assigneeId", facts())).safeParse(answer("nobody")).success).toBe(true);
    expect(modelFieldAnswerSchema(fieldTakes("sprintId", facts())).safeParse(answer("none")).success).toBe(true);
  });

  it("takes tags as a list, points as a number that isn't negative, and a day as year-month-day", () => {
    expect(modelFieldAnswerSchema({ kind: "tags", inUse: [] }).safeParse(answer(["ux"])).success).toBe(true);
    expect(modelFieldAnswerSchema({ kind: "tags", inUse: [] }).safeParse(answer("ux")).success).toBe(false);
    expect(modelFieldAnswerSchema({ kind: "number" }).safeParse(answer(5)).success).toBe(true);
    expect(modelFieldAnswerSchema({ kind: "number" }).safeParse(answer(-1)).success).toBe(false);
    expect(modelFieldAnswerSchema({ kind: "day" }).safeParse(answer("2026-02-13")).success).toBe(true);
    expect(modelFieldAnswerSchema({ kind: "day" }).safeParse(answer("13 Feb")).success).toBe(false);
  });

  it("takes any text where the list isn't known, for the check to say what's wrong", () => {
    expect(modelFieldAnswerSchema({ kind: "choice", options: [] }).safeParse(answer("Story")).success).toBe(true);
  });

  it("cuts a reason that's longer than it was asked for", () => {
    expect(shortReason("  Customers lose money every hour.  ")).toBe("Customers lose money every hour.");
    expect(shortReason("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen")).toBe("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen…");
  });
});

describe("the value an answer stands for, as a draft would set it", () => {
  it("gives a new type a state of that type", () => {
    // Story's "To Do" isn't a state of Bug: its first one that's still to do is.
    expect(suggestionOf("type", "bug", facts())).toEqual({ ok: true, fields: { type: "Bug", state: "Open" }, shown: "Bug, in Open", same: false });
    expect(suggestionOf("type", "Epic", facts())).toEqual({ ok: true, fields: { type: "Epic", state: "To Do" }, shown: "Epic", same: false });
    expect(suggestionOf("type", "Story", facts())).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("type", "Incident", facts())).toEqual({ ok: false, problem: `"Incident" isn't a type of SHOP. Use one of: Epic, Story, Bug.` });
  });

  it("gives an item that isn't in a tool yet its type alone: nothing has a state there that has to follow", () => {
    const unsaved = facts(story, { newItem: true });
    expect(suggestionOf("type", "bug", unsaved)).toEqual({ ok: true, fields: { type: "Bug" }, shown: "Bug", same: false });
    expect(suggestionOf("type", "Story", unsaved)).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("type", "Incident", unsaved)).toMatchObject({ ok: false });
  });

  it("takes a state its type has", () => {
    expect(suggestionOf("state", "in review", facts())).toEqual({ ok: true, fields: { state: "In Review" }, shown: "In Review", same: false });
    expect(suggestionOf("state", "Fixing", facts())).toEqual({ ok: false, problem: `"Fixing" isn't a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.` });
    expect(suggestionOf("state", "Removed", facts(item("ado:azureDevOps/1207")))).toMatchObject({ ok: false });
  });

  it("takes a person by id or by name, and nobody", () => {
    expect(suggestionOf("assigneeId", "daan@example.com", facts())).toEqual({ ok: true, fields: { assigneeId: "daan@example.com" }, shown: "Daan Bakker", same: false });
    expect(suggestionOf("assigneeId", "daan bakker", facts())).toMatchObject({ ok: true, fields: { assigneeId: "daan@example.com" } });
    expect(suggestionOf("assigneeId", "sanne@example.com", facts())).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("assigneeId", "nobody", facts())).toEqual({ ok: true, fields: { assigneeId: null }, shown: "Nobody", same: false });
    // Priya has only been seen in Azure DevOps.
    expect(suggestionOf("assigneeId", "priya@example.com", facts())).toEqual({ ok: false, problem: `There's no person "priya@example.com" that Jira can assign. Use an id from the list you were given, or "nobody".` });
  });

  it("takes a priority by its word", () => {
    expect(suggestionOf("priority", "critical", facts())).toEqual({ ok: true, fields: { priority: 1 }, shown: "Critical", same: false });
    expect(suggestionOf("priority", "Medium", facts())).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("priority", "Urgent", facts())).toEqual({ ok: false, problem: `"Urgent" isn't a priority. Use one of: Critical, High, Medium, Low.` });
  });

  it("takes a sprint of its project, or none", () => {
    expect(suggestionOf("sprintId", "jira:jira/37", facts())).toEqual({ ok: true, fields: { sprintId: "jira:jira/37" }, shown: "Sprint 37", same: false });
    expect(suggestionOf("sprintId", "Sprint 38", facts())).toMatchObject({ ok: true, fields: { sprintId: "jira:jira/38" } });
    expect(suggestionOf("sprintId", "none", facts())).toEqual({ ok: true, fields: { sprintId: null }, shown: "No sprint", same: true });
    expect(suggestionOf("sprintId", "ado:azureDevOps/Other\\Sprint 1", facts(item("ado:azureDevOps/1207")))).toEqual({ ok: false, problem: `There's no iteration "ado:azureDevOps/Other\\Sprint 1" that Phoenix can use. Use an id from the list you were given, or "none".` });
  });

  it("adds tags to the ones it has, one in use before a new one", () => {
    // "tech_debt" means the tag in use, so it's written as that one is; "cart" is there already.
    expect(suggestionOf("labels", ["tech_debt", "Cart", "gifts"], facts())).toEqual({ ok: true, fields: { labels: ["cart", "ux", "Tech-Debt", "gifts"] }, shown: "Tech-Debt, gifts (new)", same: false });
    expect(suggestionOf("labels", ["UX"], facts())).toMatchObject({ ok: true, same: true, fields: { labels: ["cart", "ux"] } });
    expect(suggestionOf("labels", "ux", facts())).toMatchObject({ ok: false });
    // Jira's labels have no spaces: the tool's own rule, in the tool's own words.
    expect(suggestionOf("labels", ["two words"], facts())).toMatchObject({ ok: false });
  });

  it("takes points that are 0 or more", () => {
    expect(suggestionOf("points", 5, facts())).toEqual({ ok: true, fields: { points: 5 }, shown: "5", same: false });
    expect(suggestionOf("points", 0, facts())).toMatchObject({ ok: true, fields: { points: 0 } });
    expect(suggestionOf("points", 3, facts({ ...story, estimate: { points: 3 } }))).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("points", -1, facts())).toEqual({ ok: false, problem: "Points takes a number, 0 or more." });
    expect(suggestionOf("points", "many", facts())).toMatchObject({ ok: false });
  });

  it("takes a day there is", () => {
    expect(suggestionOf("endDate", "2026-03-01", facts())).toEqual({ ok: true, fields: { endDate: "2026-03-01" }, shown: "1 Mar 2026", same: false });
    expect(suggestionOf("startDate", story.startDate, facts())).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("startDate", "2026-02-30", facts())).toEqual({ ok: false, problem: `"2026-02-30" isn't a day. Give it as year-month-day, such as 2026-11-19.` });
  });

  it("takes a parent of a kind the item may sit under, in its own tool", () => {
    const epic = item("jira:jira/SHOP-26");
    expect(suggestionOf("parentId", epic.id, facts(story, { parent: epic }))).toEqual({ ok: true, fields: { parentId: "jira:jira/SHOP-26" }, shown: `SHOP-26 ${epic.title}`, same: false });
    expect(suggestionOf("parentId", "jira:jira/SHOP-1", facts(story, { parent: item("jira:jira/SHOP-1") }))).toMatchObject({ ok: true, same: true });
    expect(suggestionOf("parentId", "jira:jira/SHOP-15", facts(story, { parent: item("jira:jira/SHOP-15") }))).toEqual({ ok: false, problem: "SHOP-15 is Story. A Story can only go under an Epic." });
    expect(suggestionOf("parentId", "ado:azureDevOps/101", facts(story, { parent: item("ado:azureDevOps/101") }))).toEqual({ ok: false, problem: "A parent has to be in the same tool: #101 is in Azure DevOps, and this item in Jira." });
    expect(suggestionOf("parentId", "jira:jira/SHOP-999", facts(story, { parent: null }))).toMatchObject({ ok: false });
    expect(suggestionOf("parentId", story.id, facts(story, { parent: story }))).toEqual({ ok: false, problem: "An item can't be its own parent." });
    // An epic stays at the top.
    expect(suggestionOf("parentId", "jira:jira/SHOP-26", facts(item("jira:jira/SHOP-1"), { parent: epic }))).toEqual({ ok: false, problem: "An Epic stays at the top level, so it has no parent to suggest." });
  });
});

describe("what a press says to the model", () => {
  it("starts the same for every field, and ends with the field's task and what its memory keeps in mind", () => {
    const priority = fieldPressPrompt("priority", { task: "Say how urgent it is.", entries: [] });
    const labels = fieldPressPrompt("labels", { task: "Say which tags fit.", entries: [{ id: "mem_1", text: "Never suggest tech debt.", by: "me", at: "2026-12-12T10:00:00.000Z" }] });
    const shared = priority.slice(0, priority.indexOf("Your field is"));
    expect(labels.startsWith(shared)).toBe(true);
    expect(priority.endsWith("Your field is Priority. Your task for it:\nSay how urgent it is.")).toBe(true);
    expect(labels.endsWith("- Never suggest tech debt.")).toBe(true);
    // It names the answer's keys: the model's server holds the answer to its form without showing it.
    for (const key of ["answer", "reason", "question", "value"]) expect(shared).toContain(key);
    // And every tool sluis reads (M34).
    expect(shared).toContain("in a planner that shows work items from Jira, Azure DevOps and GitHub.");
  });

  it("gives the item, what the field has, what it takes, and the day", () => {
    const takes = fieldTakes("assigneeId", facts());
    const compact = { id: story.id, title: story.title } as never;
    const message = fieldPressMessage("assigneeId", { item: compact, takes, now: "Sanne de Vries" }, "2026-02-04");
    expect(message).toBe(
      [
        `The item:\n{"id":"jira:jira/SHOP-14","title":"${story.title}"}`,
        "Your field: Assignee. It has now: Sanne de Vries.",
        "Assignee takes one of these, by what stands before the colon:\n- sanne@example.com: Sanne de Vries\n- daan@example.com: Daan Bakker\n- nobody: to leave it empty",
        "Today is 2026-02-04.",
      ].join("\n\n"),
    );
    expect(fieldPressMessage("priority", { item: compact, takes: fieldTakes("priority", facts()), now: "Medium" }, "2026-02-04")).toContain("Priority takes one of these:\n- Critical\n- High\n- Medium\n- Low");
    expect(fieldPressMessage("labels", { item: compact, takes: fieldTakes("labels", facts()), now: "cart, ux" }, "2026-02-04")).toContain("In use here, the most used first: ux, Tech-Debt, cart, urgent.");
  });

  it("says that an item is new, and what it asked before with my answer, last", () => {
    const compact = { id: "new:unsaved", title: "Gift cards at checkout" } as never;
    const takes = fieldTakes("priority", facts());
    const asked = [
      { question: "Is it for the checkout?", answer: 'Yes, the "new" one.' },
      { question: "Before the sale?", answer: "No." },
    ];
    const message = fieldPressMessage("priority", { item: compact, takes, now: "none", isNew: true }, "2026-02-04", asked);
    expect(message.split("\n\n")).toEqual([
      'The item:\n{"id":"new:unsaved","title":"Gift cards at checkout"}',
      "The item is new: it isn't in its tool yet, so reading it by its id finds nothing more than this. Other items can be read as always.",
      "Your field: Priority. It has now: none.",
      "Priority takes one of these:\n- Critical\n- High\n- Medium\n- Low",
      "Today is 2026-02-04.",
      'You asked the person: "Is it for the checkout?"\nThe person answered: "Yes, the \\"new\\" one."\nYou asked the person: "Before the sale?"\nThe person answered: "No."\nGo by what the person answered, and don\'t ask that again.',
    ]);
    // Without either, the message is what it was.
    expect(fieldPressMessage("priority", { item: compact, takes, now: "none" }, "2026-02-04", [])).not.toContain("asked");
  });

  it("takes a press at an item by its id or at one that isn't saved yet, never both, and up to three answers", () => {
    const newItem = { target: { system: "jira", project: "SHOP", type: "Story" }, fields: { description: "Customers can pay with a gift card." } };
    const one = { question: "Which?", answer: "That one." };
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", itemId: "jira:jira/SHOP-14" }).success).toBe(true);
    // The title may still be missing; the type is where it would go, never a field.
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", newItem }).success).toBe(true);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", newItem, asked: [one, one, one] }).success).toBe(true);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", newItem: { ...newItem, fields: { type: "Bug" } } }).success).toBe(false);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", itemId: "jira:jira/SHOP-14", newItem }).success).toBe(false);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId" }).success).toBe(false);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", newItem, asked: [one, one, one, one] }).success).toBe(false);
    expect(fieldPressRequestSchema.safeParse({ field: "parentId", newItem, asked: [{ question: "Which?", answer: " " }] }).success).toBe(false);
  });

  it("adds the item's own sprint with its days, which the item itself doesn't name", () => {
    const inSprint = { ...story, sprint: { id: "jira:jira/37", name: "Sprint 37" } };
    expect(itemSprintWords(facts(inSprint))).toBe("Sprint 37 (runs now, 2026-02-02 to 2026-02-13)");
    // A sprint the tool no longer lists is said as the item has it.
    expect(itemSprintWords(facts({ ...story, sprint: { id: "jira:jira/12", name: "Sprint 12", start: "2025-06-02T00:00:00.000Z", end: "2025-06-13T00:00:00.000Z" } }))).toBe("Sprint 12 (2025-06-02 to 2025-06-13)");
    expect(itemSprintWords(facts())).toBeUndefined();
    const message = fieldPressMessage("endDate", { item: { id: story.id } as never, takes: { kind: "day" }, now: "none", sprint: "Sprint 37 (runs now, 2026-02-02 to 2026-02-13)" }, "2026-02-04");
    expect(message).toBe(
      ['The item:\n{"id":"jira:jira/SHOP-14"}', "The item's sprint: Sprint 37 (runs now, 2026-02-02 to 2026-02-13).", "Your field: End date. It has now: none.", "End date takes a day, as year-month-day (2026-11-19).", "Today is 2026-02-04."].join("\n\n"),
    );
  });

  it("says in words that a field has the value already", () => {
    expect(alreadyHas("Priority", "High", "Customers lose money.")).toBe("Priority is High already, and that fits: Customers lose money.");
    expect(alreadyHas("Priority", "High", "")).toBe("Priority is High already, and that fits.");
  });
});
