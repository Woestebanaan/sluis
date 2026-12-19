/**
 * Reads from Jira Cloud (PLAN.md section 8). Used by the worker. Only reads:
 * see readOnlyPosts below, and http.ts.
 *
 * Details checked against Atlassian's OpenAPI specs are in docs/notes/jira-read-api.md, and for a
 * project's own fields (PLAN.md M35) in docs/notes/tool-fields.md.
 */
import {
  SETTINGS_CONNECTIONS,
  SETTINGS_MAPPING,
  type BoardSnapshot,
  type ItemPage,
  type PersonSighting,
  type ProjectToolFields,
  type SprintSighting,
  type SyncedItem,
  type ToolCatalog,
  type ToolField,
  type TypeSnapshot,
} from "@planner/core";
import { z } from "zod";
import type { JiraMapping } from "../config";
import { basicAuth, createHttpClient, ToolRequestError, type FetchLike, type HttpClient } from "../http";
import { checkList, errorText, plainMappingError, sprintStateOf, type Discovery, type FoundInJira, type ToolReader } from "../reader";
import type { OwnFields } from "../own-fields";
import { createMetaFieldsSchema, createMetaTypesSchema, jiraToolField } from "./fields";
import { jiraCommentPageSchema, jiraCommentsIncomplete, jiraFieldList, jiraIssueSchema, jiraPerson, jiraTimestamp, kindOf, mapIssue, mapJiraComments, statusCategoryOf } from "./map";

export interface JiraReaderOptions {
  /** Each project's own fields as the catalog last kept them (PLAN.md M35): asked for with each issue, and mapped by kind. */
  ownFields?: OwnFields;
  baseUrl: string;
  email: string;
  token: string;
  projects: readonly string[];
  mapping: JiraMapping;
  boards: readonly number[];
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** Names the token in error messages. The read token unless the api reads with its write token. */
  tokenName?: string;
  now?: () => Date;
  /** Issues per search page. Jira can return fewer. */
  pageSize?: number;
  /** Leave out issues finished more than this many days ago. Undefined reads them all. */
  doneDays?: number;
}

const serverInfoSchema = z.looseObject({ baseUrl: z.string(), displayUrl: z.string().nullish() });

const searchPageSchema = z.looseObject({
  issues: z.array(z.unknown()),
  nextPageToken: z.string().nullish(),
});

const countPageSchema = z.looseObject({
  issues: z.array(z.looseObject({ fields: z.looseObject({ issuetype: z.looseObject({ name: z.string() }) }) })),
  nextPageToken: z.string().nullish(),
});

const projectSchema = z.looseObject({
  key: z.string(),
  issueTypes: z
    .array(z.looseObject({ name: z.string(), subtask: z.boolean().nullish(), hierarchyLevel: z.number().nullish() }))
    .default([]),
});

const projectStatusesSchema = z.array(
  z.looseObject({
    name: z.string(),
    statuses: z.array(
      z.looseObject({
        id: z.string(),
        name: z.string(),
        statusCategory: z.looseObject({ key: z.string() }).nullish(),
      }),
    ),
  }),
);

const boardSchema = z.looseObject({
  id: z.number(),
  name: z.string(),
  type: z.string(),
  location: z.looseObject({ projectKey: z.string().nullish() }).nullish(),
});

const boardConfigurationSchema = z.looseObject({
  location: z.looseObject({ key: z.string().nullish() }).nullish(),
  columnConfig: z.looseObject({
    columns: z.array(z.looseObject({ name: z.string(), statuses: z.array(z.looseObject({ id: z.string() })).default([]) })),
  }),
});

const sprintPageSchema = z.looseObject({
  isLast: z.boolean().nullish(),
  values: z.array(
    z.looseObject({
      id: z.number(),
      name: z.string(),
      state: z.string().nullish(),
      startDate: z.string().nullish(),
      endDate: z.string().nullish(),
    }),
  ),
});

const fieldListSchema = z.array(
  z.looseObject({
    id: z.string(),
    name: z.string(),
    schema: z.looseObject({ custom: z.string().nullish() }).nullish(),
  }),
);

const projectListSchema = z.looseObject({ values: z.array(z.looseObject({ key: z.string(), name: z.string() })) });

const boardListSchema = z.looseObject({
  isLast: z.boolean().nullish(),
  values: z.array(z.looseObject({ id: z.number(), name: z.string(), type: z.string() })),
});

const SPRINT_FIELD_TYPE = "com.pyxis.greenhopper.jira:gh-sprint";
const RANK_FIELD_TYPE = "com.pyxis.greenhopper.jira:gh-lexo-rank";
/** A custom field that holds a day, not a moment. */
const DATE_FIELD_TYPE = "com.atlassian.jira.plugin.system.customfieldtypes:datepicker";

const encode = encodeURIComponent;

/** A board column's category: its statuses' category if they agree, otherwise work in progress. */
function columnCategory(statusIds: readonly string[], categories: ReadonlyMap<string, string>) {
  const found = new Set(statusIds.flatMap((id) => categories.get(id) ?? []));
  const [only] = found;
  return found.size === 1 && only ? statusCategoryOf(only) : ("in_progress" as const);
}

export function createJiraReader(options: JiraReaderOptions): ToolReader {
  const { mapping, projects } = options;
  const now = options.now ?? (() => new Date());
  const pageSize = options.pageSize ?? 100;
  const http: HttpClient = createHttpClient({
    tool: "Jira",
    baseUrl: options.baseUrl,
    authorization: basicAuth(options.email, options.token),
    tokenName: options.tokenName ?? "the read token",
    addressName: "the address",
    readOnlyPosts: [/\/rest\/api\/3\/search\/jql$/],
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  const fields = jiraFieldList(mapping);
  /** The fields asked for with an issue: the mapping's, and the project's own. */
  const withOwn = (own: readonly ToolField[]) => [...new Set([...fields, ...own.map((field) => field.id)])];

  let siteUrl: Promise<string> | undefined;
  /**
   * Scoped tokens call the API gateway, so issue links have to be built from the
   * site's own address, which Jira reports. Atlassian documents no scope for this call.
   */
  const getSiteUrl = () => {
    siteUrl ??= http.get("/rest/api/3/serverInfo", serverInfoSchema).then(
      (info) => info.displayUrl || info.baseUrl,
      (error: unknown) => {
        siteUrl = undefined;
        throw error;
      },
    );
    return siteUrl;
  };

  /**
   * Which issues changed since `since`. JQL reads dates in the token owner's profile
   * time zone, which can be hidden from the API, so this asks for "changed in the last
   * N minutes" instead. That can't be wrong by a time zone.
   */
  function changedJql(project: string, since: Date | null): string {
    if (!since) return `${projectJql(project)} ORDER BY updated ASC`;
    const minutes = Math.max(1, Math.ceil((now().getTime() - since.getTime()) / 60_000));
    return `${projectJql(project)} AND updated >= "-${minutes}m" ORDER BY updated ASC`;
  }

  /**
   * The project's issues, without those finished more than `doneDays` ago. Done is the status
   * category, so it holds for any workflow; statusCategoryChangedDate is when it got there
   * (docs/notes/jira-read-api.md).
   */
  function projectJql(project: string): string {
    const scope = `project = "${project}"`;
    return options.doneDays === undefined ? scope : `${scope} AND (statusCategory != Done OR statusCategoryChangedDate >= "-${options.doneDays}d")`;
  }

  async function* searchPages<S extends z.ZodType>(body: Record<string, unknown>, schema: S) {
    let nextPageToken: string | undefined;
    do {
      const page: z.output<S> = await http.post(
        "/rest/api/3/search/jql",
        { ...body, ...(nextPageToken ? { nextPageToken } : {}) },
        schema,
      );
      yield page;
      nextPageToken = (page as { nextPageToken?: string | null }).nextPageToken ?? undefined;
    } while (nextPageToken);
  }

  /**
   * An issue's whole discussion, when its `comment` field held only part of it: page by page,
   * oldest first (docs/notes/comments.md).
   */
  async function completeComments(raw: unknown, item: SyncedItem): Promise<void> {
    if (!jiraCommentsIncomplete(raw)) return;
    const key = item.workItem.source.externalId;
    const comments: NonNullable<SyncedItem["comments"]> = [];
    for (let startAt = 0; ; ) {
      const page = await http.get(`/rest/api/3/issue/${encode(key)}/comment?startAt=${startAt}&maxResults=100&orderBy=created`, jiraCommentPageSchema);
      comments.push(...mapJiraComments(page.comments, item.workItem.id));
      startAt += page.comments.length;
      if (page.comments.length === 0 || startAt >= (page.total ?? 0)) break;
    }
    item.comments = comments;
  }

  /** Every item of a paged list from `startAt`, 200 at a time, the most createmeta gives. */
  async function allPages<S extends z.ZodType, T>(path: string, schema: S, itemsOf: (page: z.output<S>) => T[]): Promise<T[]> {
    const all: T[] = [];
    for (let startAt = 0; ; ) {
      const page = await http.get(`${path}?startAt=${startAt}&maxResults=200`, schema);
      const items = itemsOf(page);
      all.push(...items);
      startAt += items.length;
      const total = (page as { total?: number | null }).total;
      if (items.length === 0 || total === null || total === undefined || startAt >= total) return all;
    }
  }

  /**
   * A project's own fields (PLAN.md M35): each issue type's create screen, from the createmeta
   * calls (docs/notes/tool-fields.md), without sluis's twelve. Needs the token owner's Create
   * issues permission in the project.
   */
  async function readFields(project: string): Promise<{ fields: ToolField[]; types: number }> {
    const base = `/rest/api/3/issue/createmeta/${encode(project)}/issuetypes`;
    const types = await allPages(base, createMetaTypesSchema, (page) => page.issueTypes ?? page.createMetaIssueType ?? []);
    const perType = await Promise.all(
      types.map(async (type) => {
        const metas = await allPages(`${base}/${encode(type.id)}`, createMetaFieldsSchema, (page) => page.fields ?? page.results ?? []);
        return metas.flatMap((meta) => jiraToolField(meta, { project, type: type.name }, mapping) ?? []);
      }),
    );
    return { fields: perType.flat(), types: types.length };
  }

  type ProjectStatuses = z.infer<typeof projectStatusesSchema>;
  const readStatuses = (project: string): Promise<ProjectStatuses> => http.get(`/rest/api/3/project/${encode(project)}/statuses`, projectStatusesSchema);

  /** Each project's statuses read once, for the types and the boards' columns of one catalog read. */
  function statusesOnce(): (project: string) => Promise<ProjectStatuses> {
    const reads = new Map<string, Promise<ProjectStatuses>>();
    return (project) => {
      const read = reads.get(project) ?? readStatuses(project);
      reads.set(project, read);
      return read;
    };
  }

  async function readTypes(project: string, statusesOf = readStatuses): Promise<TypeSnapshot[]> {
    const [details, statuses] = await Promise.all([http.get(`/rest/api/3/project/${encode(project)}`, projectSchema), statusesOf(project)]);
    const levels = new Map(details.issueTypes.map((type) => [type.name, type]));
    return statuses.map((type) => ({
      source: "jira" as const,
      project,
      name: type.name,
      kind: kindOf(levels.get(type.name) ?? { name: type.name }, mapping),
      states: type.statuses.map((status) => ({
        name: status.name,
        category: statusCategoryOf(status.statusCategory?.key ?? "new"),
      })),
    }));
  }

  /** Status ids to category keys, across the projects we read. Board columns only list status ids. */
  async function readStatusCategories(statusesOf = readStatuses): Promise<Map<string, string>> {
    const categories = new Map<string, string>();
    await Promise.all(
      projects.map(async (project) => {
        for (const type of await statusesOf(project)) {
          for (const status of type.statuses) {
            if (status.statusCategory) categories.set(status.id, status.statusCategory.key);
          }
        }
      }),
    );
    return categories;
  }

  async function readBoard(boardId: number, categories: ReadonlyMap<string, string>): Promise<{ board: BoardSnapshot; sprints: SprintSighting[] }> {
    const [board, configuration] = await Promise.all([
      http.get(`/rest/agile/1.0/board/${boardId}`, boardSchema),
      http.get(`/rest/agile/1.0/board/${boardId}/configuration`, boardConfigurationSchema),
    ]);
    const projectKey = board.location?.projectKey ?? configuration.location?.key;
    // The board in Jira, for a link: the address every kind of board answers, with its project so the sidebar shows (docs/notes/board-links.md).
    const site = await getSiteUrl().catch(() => null);
    const url = site ? `${site.replace(/\/+$/, "")}/secure/RapidBoard.jspa?rapidView=${boardId}${projectKey ? `&projectKey=${encode(projectKey)}` : ""}` : undefined;

    const sprints: SprintSighting[] = [];
    // Scrum boards have sprints, and so can the "simple" boards of team-managed projects, if sprints
    // are switched on there. Jira answers 400 when a board has none. Kanban boards never do.
    if (board.type !== "kanban") {
      try {
        for (let startAt = 0, done = false; !done; ) {
          const page = await http.get(`/rest/agile/1.0/board/${boardId}/sprint?startAt=${startAt}&maxResults=50`, sprintPageSchema);
          for (const sprint of page.values) {
            sprints.push({
              id: `jira:${sprint.id}`,
              source: "jira",
              name: sprint.name,
              ...(sprint.startDate ? { start: jiraTimestamp(sprint.startDate) } : {}),
              ...(sprint.endDate ? { end: jiraTimestamp(sprint.endDate) } : {}),
              ...sprintStateOf(sprint.state),
            });
          }
          startAt += page.values.length;
          done = page.isLast === true || page.values.length === 0;
        }
      } catch (error) {
        if (!(error instanceof ToolRequestError && error.status === 400)) throw error;
      }
    }

    return {
      board: {
        id: `jira:${boardId}`,
        source: "jira",
        name: board.name,
        config: {
          tool: "jira",
          type: board.type,
          projects: projectKey ? [projectKey] : [...projects],
          columns: configuration.columnConfig.columns.map((column) => {
            const statusIds = column.statuses.map((status) => status.id);
            return { name: column.name, category: columnCategory(statusIds, categories), statusIds };
          }),
          ...(url ? { url } : {}),
        },
      },
      sprints,
    };
  }

  return {
    system: "jira",
    projects,
    ...(options.doneDays === undefined ? {} : { doneDays: options.doneDays }),

    async *readItems(project: string, since: Date | null): AsyncIterable<ItemPage> {
      const own = (await options.ownFields?.(project)) ?? [];
      const context = { siteUrl: await getSiteUrl(), mapping, own };
      const body = { jql: changedJql(project, since), fields: withOwn(own), maxResults: pageSize };
      for await (const page of searchPages(body, searchPageSchema)) {
        const items: SyncedItem[] = [];
        const skipped: ItemPage["skipped"] = [];
        for (const raw of page.issues) {
          try {
            const item = mapIssue(raw, context);
            await completeComments(raw, item);
            items.push(item);
          } catch (error) {
            const key = (raw as { key?: unknown } | null)?.key;
            const externalId = typeof key === "string" ? key : "(no key)";
            skipped.push({ externalId, itemId: `jira:${externalId}`, reason: plainMappingError("Jira's", error) });
          }
        }
        // JQL also matches a project's name, but everything else here goes by its key. Carrying on
        // would store items under one project and look for them under another.
        const actual = items.find((item) => item.workItem.source.project !== project)?.workItem.source.project;
        if (actual) {
          throw new Error(`The Jira connection names the project "${project}", but Jira calls that project ${actual}. Use the key, ${actual}, in ${SETTINGS_CONNECTIONS}.`);
        }
        yield { items, skipped, ignored: 0 };
      }
    },

    async readItem(externalId: string): Promise<SyncedItem | null> {
      // The key's project, which is the issue's unless it moved: then it's dropped below anyway.
      const own = (await options.ownFields?.(externalId.replace(/-\d+$/, ""))) ?? [];
      const [context, raw] = await Promise.all([
        getSiteUrl().then((url) => ({ siteUrl: url, mapping, own })),
        http.getOrNull(
          `/rest/api/3/issue/${encode(externalId)}?fields=${encode(withOwn(own).join(","))}`,
          jiraIssueSchema,
        ),
      ]);
      if (!raw) return null;
      const item = mapIssue(raw, context);
      // A moved issue answers under its new key, in a project we may not read.
      if (!projects.includes(item.workItem.source.project)) return null;
      await completeComments(raw, item);
      return item;
    },

    async readCatalog(): Promise<ToolCatalog> {
      const errors: string[] = [];
      const statusesOf = statusesOnce();
      const types = (
        await Promise.all(
          projects.map(async (project) => {
            try {
              return await readTypes(project, statusesOf);
            } catch (error) {
              errors.push(`Couldn't read the types of Jira project ${project}: ${errorText(error)}`);
              return [];
            }
          }),
        )
      ).flat();

      // Each project's own fields, read whole or not kept: a project that fails keeps what it had.
      const fields = (
        await Promise.all(
          projects.map(async (project): Promise<ProjectToolFields | null> => {
            try {
              return { source: "jira", project, fields: (await readFields(project)).fields };
            } catch (error) {
              errors.push(`Couldn't read the fields of Jira project ${project}: ${errorText(error)}`);
              return null;
            }
          }),
        )
      ).filter((read) => read !== null);

      const boards: BoardSnapshot[] = [];
      const sprints: SprintSighting[] = [];
      let boardsComplete = true;
      const categories = options.boards.length > 0 ? await readStatusCategories(statusesOf).catch(() => new Map<string, string>()) : new Map<string, string>();
      // Side by side; the results keep the order of JIRA_BOARDS.
      const read = await Promise.allSettled(options.boards.map((boardId) => readBoard(boardId, categories)));
      for (const [index, result] of read.entries()) {
        if (result.status === "fulfilled") {
          boards.push(result.value.board);
          sprints.push(...result.value.sprints);
        } else {
          boardsComplete = false;
          errors.push(`Couldn't read Jira board ${options.boards[index]}: ${errorText(result.reason)}`);
        }
      }
      return { types, fields, boards, sprints, boardsComplete, errors };
    },

    // "Get current user": the account the email and token of the connection belong to.
    async whoAmI(): Promise<PersonSighting | undefined> {
      try {
        return jiraPerson(await http.get("/rest/api/3/myself", z.unknown()));
      } catch {
        return undefined;
      }
    },

    async countByType(project: string): Promise<Record<string, number>> {
      const counts: Record<string, number> = {};
      // Counted the way they're read, so the counts compare with what the sync holds.
      const body = { jql: projectJql(project), fields: ["issuetype"], maxResults: 1000 };
      for await (const page of searchPages(body, countPageSchema)) {
        for (const issue of page.issues) {
          const name = issue.fields.issuetype.name;
          counts[name] = (counts[name] ?? 0) + 1;
        }
      }
      return counts;
    },

    async discover({ mappingOnly = false } = {}): Promise<Discovery> {
      const { checks, check } = checkList();
      const mappingHints: string[] = [];
      const found: FoundInJira = { storyPoints: [], sprint: [], rank: [], startDate: [], boards: [] };
      const option = (field: { id: string; name: string }) => ({ id: field.id, name: field.name });

      await check("Reach the site", getSiteUrl, (url) => url);

      const fieldList = await check(
        "Read the field list",
        () => http.get("/rest/api/3/field", fieldListSchema),
        (list) => `${list.length} fields`,
      );
      if (fieldList) {
        const sprintField = fieldList.find((field) => field.schema?.custom === SPRINT_FIELD_TYPE);
        const rankField = fieldList.find((field) => field.schema?.custom === RANK_FIELD_TYPE);
        const pointFields = fieldList.filter((field) => /story ?points?/i.test(field.name));
        mappingHints.push("jira:");
        if (pointFields.length === 0) mappingHints.push("  # No field named like story points was found. Leave the default, or pick your estimate field.");
        for (const field of pointFields.slice(1)) mappingHints.push(`  # Also found: ${field.id} ("${field.name}")`);
        if (pointFields[0]) mappingHints.push(`  storyPointsField: ${pointFields[0].id}   # "${pointFields[0].name}"`);
        if (sprintField) mappingHints.push(`  sprintField: ${sprintField.id}`);
        if (rankField) mappingHints.push(`  rankField: ${rankField.id}`);
        // The timeline's own start date: a date picker with that name (docs/notes/dates.md).
        const startFields = fieldList.filter((field) => field.schema?.custom === DATE_FIELD_TYPE && /^start ?date$/i.test(field.name));
        if (startFields[0]) mappingHints.push(`  startDateField: ${startFields[0].id}   # "${startFields[0].name}"`);
        for (const field of startFields.slice(1)) mappingHints.push(`  # Also found: ${field.id} ("${field.name}")`);
        found.storyPoints = pointFields.map(option);
        found.sprint = sprintField ? [option(sprintField)] : [];
        found.rank = rankField ? [option(rankField)] : [];
        found.startDate = startFields.map(option);

        const known = new Set(fieldList.map((field) => field.id));
        for (const [name, id] of [
          ["story points field", mapping.storyPointsField],
          ["sprint field", mapping.sprintField],
          ["rank field", mapping.rankField],
          ...(mapping.startDateField ? ([["start date field", mapping.startDateField]] as const) : []),
        ] as const) {
          if (!known.has(id)) {
            checks.push({ label: `Jira's ${name} in the mapping`, ok: false, ofMapping: true, detail: `${id} doesn't exist on this site. Pick the right one on ${SETTINGS_MAPPING}.` });
          }
        }
      }

      // Listing projects is only a help here, so a token that can't do it just skips this.
      const visible = await http.get("/rest/api/3/project/search?maxResults=100", projectListSchema).catch(() => undefined);

      const boardHints: string[] = [];
      for (const project of projects) {
        if (visible && !visible.values.some((candidate) => candidate.key === project)) {
          const named = visible.values.find(
            (candidate) => candidate.name.toLowerCase() === project.toLowerCase() || candidate.key.toLowerCase() === project.toLowerCase(),
          );
          const keys = visible.values.map((candidate) => `${candidate.key} ("${candidate.name}")`).join(", ");
          checks.push({
            label: `Project ${project}`,
            ok: false,
            detail: named
              ? `This needs the project's key, not its name. Use ${named.key} in ${SETTINGS_CONNECTIONS}.`
              : `No project has this key. This token can see: ${keys || "no projects at all"}.`,
          });
          continue;
        }
        await check(
          `Read project ${project}`,
          async () => (await readTypes(project)).length,
          (count) => `${count} issue types`,
        );
        if (!mappingOnly) {
          await check(
            `Read the fields of ${project}`,
            () => readFields(project),
            ({ fields: found, types }) => `${new Set(found.map((field) => field.id)).size} fields of its own on ${types} issue types`,
            "Without it, the project's own fields don't show in sluis. Reading them needs the Create issues permission in the project.",
          );
        }
        await check(
          `Search issues in ${project}`,
          () => http.post("/rest/api/3/search/jql", { jql: `project = "${project}"`, fields, maxResults: 1 }, searchPageSchema),
          (page) => (page.issues.length > 0 ? "OK" : "OK, but the project looks empty"),
        );
        const boards = await check(
          `List boards in ${project}`,
          () => http.get(`/rest/agile/1.0/board?projectKeyOrId=${encode(project)}&maxResults=50`, boardListSchema),
          (list) => `${list.values.length} boards`,
        );
        for (const board of boards?.values ?? []) {
          boardHints.push(`  # ${board.id}: "${board.name}" (${board.type}, ${project})`);
          // A board that spans two connected projects is listed under the first.
          if (!found.boards.some((known) => known.id === board.id)) found.boards.push({ id: board.id, name: board.name, type: board.type, project });
        }
      }
      if (boardHints.length > 0) mappingHints.push("jiraBoards: []   # pick from these:", ...boardHints);

      const categories = options.boards.length > 0 ? await readStatusCategories().catch(() => new Map<string, string>()) : new Map<string, string>();
      for (const boardId of options.boards) {
        await check(
          `Read board ${boardId}`,
          () => readBoard(boardId, categories),
          (result) => `"${result.board.name}", ${result.board.config.columns.length} columns, ${result.sprints.length} sprints`,
        );
      }

      return { checks, mappingHints, found: { jira: found } };
    },
  };
}
