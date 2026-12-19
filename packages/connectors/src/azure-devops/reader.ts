/**
 * Reads from Azure DevOps Services (PLAN.md section 8), and each project's own fields for the
 * catalog (M35, docs/notes/tool-fields.md). Used by the worker. Only
 * reads: see readOnlyPosts below, and http.ts.
 *
 * Details checked against Microsoft's reference are in docs/notes/ado-read-api.md.
 */
import type {
  BoardSnapshot,
  ItemComment,
  ItemPage,
  Kind,
  PersonSighting,
  ProjectToolFields,
  SprintSighting,
  StatusCategory,
  SyncedItem,
  ToolCatalog,
  ToolField,
  TypeSnapshot,
  ItemStatus,
} from "@planner/core";
import { z } from "zod";
import type { AdoMapping } from "../config";
import { basicAuth, createHttpClient, type FetchLike, type HttpClient } from "../http";
import { checkList, errorText, plainMappingError, sprintStateOf, type Discovery, type FoundInAdo, type ToolReader } from "../reader";
import type { OwnFields } from "../own-fields";
import { adoToolField, orgFieldsSchema, typeFieldsWithValuesSchema, type AdoOrgField } from "./fields";
import { ADO_IDENTITY_FIELDS, adoCommentCount, adoCommentListSchema, adoPersonIn, mapAdoComments, mapWorkItem, UnknownStateError, type AdoMapContext, type AdoProjectMeta } from "./map";

export interface AdoBoardRef {
  project: string;
  team: string;
  backlog: string;
}

export interface AdoReaderOptions {
  /** Each project's own fields as the catalog last kept them (PLAN.md M35), mapped by kind. A work item comes with all its fields anyway. */
  ownFields?: OwnFields;
  org: string;
  pat: string;
  projects: readonly string[];
  mapping: AdoMapping;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** Names the token in error messages. The read token unless the api reads with its write token. */
  tokenName?: string;
  /** Ids per WIQL query. WIQL refuses more than 20,000 results at once. */
  queryLimit?: number;
  /** Leave out work items finished more than this many days ago. Undefined reads them all. */
  doneDays?: number;
}

const API = "api-version=7.1";
/** The comments API is still a preview in 7.1 (docs/notes/comments.md). */
const COMMENTS_API = "api-version=7.1-preview.4";
/** Items whose comments are read at once, out of a page. */
const COMMENT_READS = 4;
/** The workitemsbatch limit. */
const BATCH_SIZE = 200;
const WIQL_LIMIT = 20_000;

const wiqlSchema = z.looseObject({
  asOf: z.string().nullish(),
  workItems: z.array(z.looseObject({ id: z.number() })),
});

const batchSchema = z.looseObject({ value: z.array(z.unknown()) });

const categoriesSchema = z.looseObject({
  value: z.array(
    z.looseObject({
      referenceName: z.string(),
      workItemTypes: z.array(z.looseObject({ name: z.string() })),
    }),
  ),
});

const statesSchema = z.looseObject({
  value: z.array(z.looseObject({ name: z.string(), category: z.string() })),
});

const boardSchema = z.looseObject({
  id: z.string().nullish(),
  name: z.string(),
  columns: z.array(
    z.looseObject({
      name: z.string(),
      columnType: z.string(),
      isSplit: z.boolean().nullish(),
      stateMappings: z.record(z.string(), z.string()).nullish(),
    }),
  ),
  fields: z.looseObject({
    columnField: z.looseObject({ referenceName: z.string() }),
    doneField: z.looseObject({ referenceName: z.string() }).nullish(),
  }),
});

/**
 * A board's card rules (docs/notes/tags.md). The reference leaves `rules` untyped; the tag colors
 * are its `tagStyle` list, each with the tag's name and its colors in `settings`.
 */
const cardRulesSchema = z.looseObject({
  rules: z
    .looseObject({
      tagStyle: z
        .array(
          z.looseObject({
            name: z.string(),
            isEnabled: z.union([z.boolean(), z.string()]).nullish(),
            settings: z.record(z.string(), z.unknown()).nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});

/** The enabled tag colors among a board's card rules. Azure DevOps sends isEnabled as the string "True" (docs/notes/tags.md). */
function tagColorsOf(rules: z.infer<typeof cardRulesSchema> | null): { tag: string; background: string; text?: string }[] {
  return (rules?.rules?.tagStyle ?? []).flatMap((rule) => {
    const enabled = rule.isEnabled === undefined || rule.isEnabled === null || rule.isEnabled === true || (typeof rule.isEnabled === "string" && rule.isEnabled.toLowerCase() === "true");
    const background = rule.settings?.["background-color"];
    const text = rule.settings?.["color"];
    if (!enabled || typeof background !== "string" || rule.name.trim() === "") return [];
    return [{ tag: rule.name, background, ...(typeof text === "string" ? { text } : {}) }];
  });
}

const iterationsSchema = z.looseObject({
  value: z.array(
    z.looseObject({
      name: z.string(),
      path: z.string().nullish(),
      attributes: z
        .looseObject({
          startDate: z.string().nullish(),
          finishDate: z.string().nullish(),
          timeFrame: z.string().nullish(),
        })
        .nullish(),
    }),
  ),
});

const namedListSchema = z.looseObject({ value: z.array(z.looseObject({ name: z.string() })) });

const typeFieldsSchema = z.looseObject({ value: z.array(z.looseObject({ referenceName: z.string() })) });

const CATEGORY_KINDS: Record<string, Kind> = {
  "Microsoft.EpicCategory": "epic",
  "Microsoft.FeatureCategory": "feature",
  "Microsoft.RequirementCategory": "story",
  "Microsoft.TaskCategory": "task",
  "Microsoft.BugCategory": "bug",
};

const COLUMN_CATEGORIES: Record<string, StatusCategory> = {
  incoming: "todo",
  inProgress: "in_progress",
  outgoing: "done",
};

/**
 * A board column's category from the states it holds: each work item type's state for the
 * column, and that state's category in the process. So a "Refinement" column of New items is
 * to do, though Azure DevOps calls every middle column "in progress". The most of them wins; a
 * tie, or a column with no known states, goes by the column's type.
 */
export function columnCategory(column: { columnType: string; stateMappings?: Record<string, string> | null }, meta: Pick<AdoProjectMeta, "states">): StatusCategory {
  const byType = COLUMN_CATEGORIES[column.columnType] ?? "in_progress";
  const counts = new Map<StatusCategory, number>();
  for (const [type, state] of Object.entries(column.stateMappings ?? {})) {
    const status = meta.states.get(type)?.get(state);
    if (status === "todo" || status === "in_progress" || status === "done") counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  const most = Math.max(0, ...counts.values());
  if (most === 0) return byType;
  const leaders = [...counts].filter(([, count]) => count === most).map(([category]) => category);
  return leaders.length === 1 ? leaders[0]! : leaders.includes(byType) ? byType : leaders[0]!;
}

const encode = encodeURIComponent;

/** The board's id here: readable, and the same across syncs. */
export function adoBoardId(ref: AdoBoardRef): string {
  const slug = `${ref.project}-${ref.team}-${ref.backlog}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `ado:${slug}`;
}

export function createAdoReader(options: AdoReaderOptions): ToolReader {
  const { mapping, org, projects } = options;
  const queryLimit = options.queryLimit ?? WIQL_LIMIT;
  const http: HttpClient = createHttpClient({
    tool: "Azure DevOps",
    baseUrl: `https://dev.azure.com/${encode(org)}`,
    // Microsoft's documented form: an empty username with the PAT as the password.
    authorization: basicAuth("", options.pat),
    tokenName: options.tokenName ?? "the read token",
    addressName: "the organization",
    readOnlyPosts: [/\/_apis\/wit\/wiql$/, /\/_apis\/wit\/workitemsbatch$/],
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  const statusOf = (category: string): ItemStatus => {
    switch (category) {
      case "Proposed":
        return "todo";
      case "InProgress":
        return "in_progress";
      case "Resolved":
        return mapping.resolvedStatus;
      case "Completed":
        return "done";
      case "Removed":
        return "removed";
      default:
        return "in_progress";
    }
  };

  const metaCache = new Map<string, Promise<{ meta: AdoProjectMeta; types: TypeSnapshot[] }>>();

  async function loadMeta(project: string): Promise<{ meta: AdoProjectMeta; types: TypeSnapshot[] }> {
    const categories = await http.get(`/${encode(project)}/_apis/wit/workitemtypecategories?${API}`, categoriesSchema);
    const kinds = new Map<string, Kind>();
    // A type can be in two categories: the Basic process puts Issue in both Requirement and
    // Bug. It's planned like a story, so the Bug category goes first and anything else overrides it.
    const isBugCategory = (category: { referenceName: string }) => category.referenceName === "Microsoft.BugCategory";
    for (const category of [...categories.value.filter(isBugCategory), ...categories.value.filter((c) => !isBugCategory(c))]) {
      const kind = CATEGORY_KINDS[category.referenceName];
      if (!kind) continue;
      for (const type of category.workItemTypes) kinds.set(type.name, kind);
    }
    for (const [name, kind] of Object.entries(mapping.kinds)) kinds.set(name, kind);

    const states = new Map<string, Map<string, ItemStatus>>();
    const types: TypeSnapshot[] = (
      await Promise.all(
        [...kinds].map(async ([name, kind]): Promise<TypeSnapshot | null> => {
          const list = await http.get(`/${encode(project)}/_apis/wit/workitemtypes/${encode(name)}/states?${API}`, statesSchema);
          // For a type the project doesn't have, Azure DevOps answers 200 with no states. A real type
          // always has some. The mapping's kinds can name such a type: Bug doesn't exist in Basic.
          if (list.value.length === 0) {
            kinds.delete(name);
            return null;
          }
          states.set(name, new Map(list.value.map((state) => [state.name, statusOf(state.category)])));
          return {
            source: "azure-devops",
            project,
            name,
            kind,
            states: list.value.map((state) => ({ name: state.name, category: statusOf(state.category) })),
          };
        }),
      )
    ).filter((type) => type !== null);
    return { meta: { kinds, states }, types };
  }

  /**
   * A project's own fields (PLAN.md M35): each of its types' fields with their allowed values,
   * typed by the organization's field list `org` (docs/notes/tool-fields.md), without sluis's twelve.
   */
  async function readFields(project: string, org: ReadonlyMap<string, AdoOrgField>): Promise<{ fields: ToolField[]; types: number }> {
    const { types } = await getMeta(project);
    const perType = await Promise.all(
      types.map(async (type) => {
        const list = await http.get(`/${encode(project)}/_apis/wit/workitemtypes/${encode(type.name)}/fields?$expand=allowedValues&${API}`, typeFieldsWithValuesSchema);
        return list.value.flatMap((field) => adoToolField(field, org.get(field.referenceName), { project, type: type.name }, mapping) ?? []);
      }),
    );
    return { fields: perType.flat(), types: types.length };
  }

  /** The organization's fields by reference name, read once for every project's. */
  const readOrgFields = async () => new Map((await http.get(`/_apis/wit/fields?${API}`, orgFieldsSchema)).value.map((field) => [field.referenceName, field]));

  const getMeta = (project: string) => {
    let cached = metaCache.get(project);
    if (!cached) {
      cached = loadMeta(project);
      cached.catch(() => metaCache.delete(project));
      metaCache.set(project, cached);
    }
    return cached;
  };

  /**
   * Leaves out work items finished more than `doneDays` ago: in a state of the Completed or
   * Removed category (or Resolved, when the mapping counts it as done) since before then.
   * WIQL has no state category, so the project's own state names go in; StateChangeDate is
   * when an item got its state (docs/notes/ado-read-api.md).
   */
  async function doneWindow(project: string): Promise<string> {
    if (options.doneDays === undefined) return "";
    const { meta } = await getMeta(project);
    const finished = new Set([...meta.states.values()].flatMap((states) => [...states].flatMap(([name, status]) => (status === "done" || status === "removed" ? [name] : []))));
    if (finished.size === 0) return "";
    // WIQL string literals escape a quote by doubling it.
    const names = [...finished].map((name) => `'${name.replaceAll("'", "''")}'`).join(", ");
    return ` AND ([System.State] NOT IN (${names}) OR [Microsoft.VSTS.Common.StateChangeDate] >= @Today - ${options.doneDays})`;
  }

  /**
   * WIQL refuses more than 20,000 results, so this walks by id. That also means a
   * page's order has nothing to do with the changed date, which is why the sync job
   * only moves its cursor once a whole read has finished.
   */
  async function* queryIds(project: string, condition: string): AsyncGenerator<{ ids: number[]; asOf?: string }> {
    let afterId = 0;
    for (;;) {
      const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] > ${afterId}${condition} ORDER BY [System.Id]`;
      const result = await http.post(
        `/${encode(project)}/_apis/wit/wiql?timePrecision=true&$top=${queryLimit}&${API}`,
        { query },
        wiqlSchema,
      );
      const ids = result.workItems.map((item) => item.id);
      if (ids.length > 0) yield { ids, ...(result.asOf ? { asOf: result.asOf } : {}) };
      const last = ids.at(-1);
      if (last === undefined || ids.length < queryLimit) return;
      afterId = last;
    }
  }

  async function readBatch(project: string, ids: readonly number[]) {
    const prefix = project ? `/${encode(project)}` : "";
    // errorPolicy omit: an item deleted since the query comes back as null, and doesn't fail the rest.
    const batch = await http.post(
      `${prefix}/_apis/wit/workitemsbatch?${API}`,
      { ids, $expand: "relations", errorPolicy: "omit" },
      batchSchema,
    );
    return batch.value.filter((item) => item !== null);
  }

  /** Every comment on one work item, oldest first, page by page. */
  async function readComments(project: string, id: number, itemId: string): Promise<ItemComment[]> {
    const comments: ItemComment[] = [];
    let token: string | undefined;
    do {
      const page = await http.get(
        `/${encode(project)}/_apis/wit/workItems/${id}/comments?$top=200&order=asc${token ? `&continuationToken=${encode(token)}` : ""}&${COMMENTS_API}`,
        adoCommentListSchema,
      );
      comments.push(...mapAdoComments(page, itemId));
      token = page.continuationToken ?? undefined;
    } while (token);
    return comments;
  }

  /**
   * Adds each item's discussion: read for the items that have comments, empty for those with
   * none. When the fields don't say how many there are, the item keeps what the sync stored.
   */
  async function withComments(project: string, pairs: readonly { raw: unknown; item: SyncedItem }[]): Promise<void> {
    const queue = pairs.filter(({ raw }) => adoCommentCount(raw) !== undefined);
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { raw, item } = next;
        item.comments = (adoCommentCount(raw) ?? 0) > 0 ? await readComments(project, Number(item.workItem.source.externalId), item.workItem.id) : [];
      }
    };
    await Promise.all(Array.from({ length: COMMENT_READS }, work));
  }

  /** Type and state pairs a freshly loaded process still didn't list, so they aren't reloaded for again. */
  const unlisted = new Set<string>();

  /**
   * Maps with this project's process. For a state the process doesn't list, it reloads the process once, because
   * someone may have just added that state. If it's still missing, the state was removed from the process after the
   * item got it (Azure DevOps leaves it on the item), and the item counts as in progress, keeping its state's name.
   */
  async function mapWithMeta(project: string, raw: unknown, own: readonly ToolField[]): Promise<SyncedItem | null> {
    const context = async (): Promise<AdoMapContext> => ({ org, mapping, meta: (await getMeta(project)).meta, own });
    try {
      return mapWorkItem(raw, await context());
    } catch (error) {
      if (!(error instanceof UnknownStateError)) throw error;
      const fields = (raw as { fields: Record<string, unknown> }).fields;
      const key = JSON.stringify([project, fields["System.WorkItemType"], fields["System.State"]]);
      if (!unlisted.has(key)) {
        metaCache.delete(project);
        unlisted.add(key);
      }
      return mapWorkItem(raw, { ...(await context()), unlistedState: "in_progress" });
    }
  }

  async function readBoard(ref: AdoBoardRef): Promise<{ board: BoardSnapshot; sprints: SprintSighting[] }> {
    const base = `/${encode(ref.project)}/${encode(ref.team)}/_apis/work`;
    const [board, iterations, { meta }, rules] = await Promise.all([
      http.get(`${base}/boards/${encode(ref.backlog)}?${API}`, boardSchema),
      http.get(`${base}/teamsettings/iterations?${API}`, iterationsSchema),
      getMeta(ref.project),
      // Only for the tags' colors: a board whose rules can't be read still counts, without colors.
      http.get(`${base}/boards/${encode(ref.backlog)}/cardrulesettings?${API}`, cardRulesSchema).catch(() => null),
    ]);
    const tagColors = tagColorsOf(rules);
    return {
      board: {
        id: adoBoardId(ref),
        source: "azure-devops",
        name: `${ref.team}: ${board.name}`,
        config: {
          tool: "azure-devops",
          project: ref.project,
          team: ref.team,
          backlog: ref.backlog,
          columns: board.columns.map((column) => ({
            name: column.name,
            category: columnCategory(column, meta),
            stateMappings: column.stateMappings ?? {},
            isSplit: column.isSplit ?? false,
          })),
          fields: {
            column: board.fields.columnField.referenceName,
            ...(board.fields.doneField ? { done: board.fields.doneField.referenceName } : {}),
          },
          ...(tagColors.length > 0 ? { tagColors } : {}),
          // As the browser shows a team's board: by its backlog level's name (docs/notes/board-links.md).
          url: `https://dev.azure.com/${encode(org)}/${encode(ref.project)}/_boards/board/t/${encode(ref.team)}/${encode(ref.backlog)}`,
        },
      },
      sprints: iterations.value.flatMap((iteration) => {
        if (!iteration.path) return [];
        const { attributes } = iteration;
        return [
          {
            id: `ado:${iteration.path}`,
            source: "azure-devops" as const,
            name: iteration.name,
            ...(attributes?.startDate ? { start: new Date(attributes.startDate).toISOString() } : {}),
            ...(attributes?.finishDate ? { end: new Date(attributes.finishDate).toISOString() } : {}),
            ...sprintStateOf(attributes?.timeFrame),
          },
        ];
      }),
    };
  }

  return {
    system: "azure-devops",
    projects,
    ...(options.doneDays === undefined ? {} : { doneDays: options.doneDays }),

    async *readItems(project: string, since: Date | null): AsyncIterable<ItemPage> {
      const condition = (since ? ` AND [System.ChangedDate] > '${since.toISOString()}'` : "") + (await doneWindow(project));
      // Read once for the whole read: the catalog changes at the full sync, not between pages.
      const own = (await options.ownFields?.(project)) ?? [];
      let asOf: string | undefined;
      for await (const result of queryIds(project, condition)) {
        // The first query's time is the safe one: anything that changed after it is newer than the cursor.
        asOf ??= result.asOf;
        for (let i = 0; i < result.ids.length; i += BATCH_SIZE) {
          const raws = await readBatch(project, result.ids.slice(i, i + BATCH_SIZE));
          const page: ItemPage = { items: [], skipped: [], ignored: 0, ...(asOf ? { asOf } : {}) };
          const mapped: { raw: unknown; item: SyncedItem }[] = [];
          for (const raw of raws) {
            try {
              const item = await mapWithMeta(project, raw, own);
              if (item) {
                page.items.push(item);
                mapped.push({ raw, item });
              } else page.ignored++;
            } catch (error) {
              const id = (raw as { id?: unknown } | null)?.id;
              const externalId = typeof id === "number" ? String(id) : "(no id)";
              page.skipped.push({ externalId, itemId: `ado:${externalId}`, reason: plainMappingError("Azure DevOps'", error) });
            }
          }
          await withComments(project, mapped);
          yield page;
        }
      }
    },

    async readItem(externalId: string): Promise<SyncedItem | null> {
      const id = Number(externalId);
      if (!Number.isInteger(id)) return null;
      const [raw] = await readBatch("", [id]);
      if (!raw) return null;
      const project = (raw as { fields?: Record<string, unknown> }).fields?.["System.TeamProject"];
      // Moved to a project we don't read. As far as this app goes, it's gone.
      if (typeof project !== "string" || !projects.includes(project)) return null;
      const item = await mapWithMeta(project, raw, (await options.ownFields?.(project)) ?? []);
      if (item) await withComments(project, [{ raw, item }]);
      return item;
    },

    async readCatalog(): Promise<ToolCatalog> {
      const errors: string[] = [];
      const types = (
        await Promise.all(
          projects.map(async (project) => {
            try {
              // Fresh on every catalog read, so renamed states and new types are picked up.
              metaCache.delete(project);
              return (await getMeta(project)).types;
            } catch (error) {
              errors.push(`Couldn't read the types of Azure DevOps project ${project}: ${errorText(error)}`);
              return [];
            }
          }),
        )
      ).flat();

      // Each project's own fields, read whole or not kept: a project that fails keeps what it had.
      const fields: ProjectToolFields[] = [];
      try {
        const org = await readOrgFields();
        for (const project of projects) {
          try {
            fields.push({ source: "azure-devops", project, fields: (await readFields(project, org)).fields });
          } catch (error) {
            errors.push(`Couldn't read the fields of Azure DevOps project ${project}: ${errorText(error)}`);
          }
        }
      } catch (error) {
        errors.push(`Couldn't read the organization's fields in Azure DevOps: ${errorText(error)}`);
      }

      const boards: BoardSnapshot[] = [];
      const sprints: SprintSighting[] = [];
      let boardsComplete = true;
      for (const ref of mapping.boards) {
        try {
          const result = await readBoard(ref);
          boards.push(result.board);
          sprints.push(...result.sprints);
        } catch (error) {
          boardsComplete = false;
          errors.push(`Couldn't read the ${ref.backlog} board of ${ref.project}/${ref.team}: ${errorText(error)}`);
        }
      }
      return { types, fields, boards, sprints, boardsComplete, errors };
    },

    // The read token may read work items and nothing about its owner, but a query knows "@Me":
    // the newest item I'm assigned, or made, or changed, has me in that field as the sync sees me.
    async whoAmI(): Promise<PersonSighting | undefined> {
      try {
        for (const field of ADO_IDENTITY_FIELDS) {
          for (const project of options.projects) {
            const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [${field}] = @Me ORDER BY [System.ChangedDate] DESC`;
            const found = await http.post(`/${encode(project)}/_apis/wit/wiql?$top=1&${API}`, { query }, wiqlSchema);
            const id = found.workItems[0]?.id;
            if (id === undefined) continue;
            const [item] = await readBatch(project, [id]);
            const person = adoPersonIn(item, field);
            if (person) return person;
          }
        }
      } catch {
        // Not knowing who the token belongs to is no reason to fail: the settings page lets me pick.
      }
      return undefined;
    },

    async countByType(project: string): Promise<Record<string, number>> {
      const counts: Record<string, number> = {};
      const { types } = await getMeta(project);
      const names = new Set(types.map((type) => type.name));
      for (const name of names) {
        // WIQL string literals escape a quote by doubling it.
        // Counted the way they're read, so the counts compare with what the sync holds.
        const condition = ` AND [System.WorkItemType] = '${name.replaceAll("'", "''")}'${await doneWindow(project)}`;
        let total = 0;
        for await (const result of queryIds(project, condition)) total += result.ids.length;
        if (total > 0) counts[name] = total;
      }
      return counts;
    },

    async discover({ mappingOnly = false } = {}): Promise<Discovery> {
      const { checks, check } = checkList();
      const mappingHints: string[] = [];
      const found: FoundInAdo = { storyPoints: [], boards: [] };

      const boardHints: string[] = [];
      const pointFields = new Map<string, string[]>();
      for (const project of projects) {
        const meta = await check(
          `Read project ${project}`,
          async () => {
            metaCache.delete(project);
            return getMeta(project);
          },
          ({ types }) => `${types.length} work item types`,
        );
        await check(
          `Query work items in ${project}`,
          () => http.post(`/${encode(project)}/_apis/wit/wiql?timePrecision=true&$top=1&${API}`, { query: "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project" }, wiqlSchema),
          (result) => (result.workItems.length > 0 ? "OK" : "OK, but the project looks empty"),
        );

        if (!mappingOnly) {
          await check(
            `Read the fields of ${project}`,
            async () => readFields(project, await readOrgFields()),
            ({ fields: found, types }) => `${new Set(found.map((field) => field.id)).size} fields of its own on ${types} work item types`,
            "Without it, the project's own fields don't show in sluis.",
          );
        }

        const requirement = meta?.types.find((type) => type.kind === "story");
        if (requirement) {
          const fields = await check(
            `Read the fields of ${requirement.name}`,
            () => http.get(`/${encode(project)}/_apis/wit/workitemtypes/${encode(requirement.name)}/fields?${API}`, typeFieldsSchema),
            (list) => `${list.value.length} fields`,
          );
          const names = new Set(fields?.value.map((field) => field.referenceName));
          const pointsField = ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort", "Microsoft.VSTS.Scheduling.Size"].find((name) => names.has(name));
          if (pointsField) pointFields.set(pointsField, [...(pointFields.get(pointsField) ?? []), `${requirement.name} in ${project}`]);
        }

        const teams = await check(
          `List teams in ${project}`,
          () => http.get(`/_apis/projects/${encode(project)}/teams?${API}`, namedListSchema),
          (list) => `${list.value.length} teams`,
        );
        for (const team of teams?.value ?? []) {
          // A team that's broken in Azure DevOps (its backlog iteration deleted, TF400497) only matters if a board of it is read.
          const used = mapping.boards.some((ref) => ref.project === project && ref.team === team.name);
          const boards = await check(
            `List boards of ${team.name}`,
            () => http.get(`/${encode(project)}/${encode(team.name)}/_apis/work/boards?${API}`, namedListSchema),
            (list) => `${list.value.length} boards`,
            used ? undefined : "No board of this team is in the mapping, so the sync isn't affected.",
          );
          for (const board of boards?.value ?? []) {
            boardHints.push(`    # - { project: ${JSON.stringify(project)}, team: ${JSON.stringify(team.name)}, backlog: ${JSON.stringify(board.name)} }`);
            found.boards.push({ project, team: team.name, backlog: board.name });
          }
        }
      }
      if (pointFields.size > 0) {
        const names = [...pointFields.keys()];
        found.storyPoints = names;
        const used = [...pointFields.values()].flat().join(", ");
        mappingHints.push(`  storyPointsField: ${names.length === 1 ? names[0] : `[${names.join(", ")}]`}   # used by ${used}`);
      }
      if (boardHints.length > 0) mappingHints.push("  boards:   # pick from these:", ...boardHints);
      if (mappingHints.length > 0) mappingHints.unshift("azureDevOps:");

      for (const ref of mapping.boards) {
        await check(
          `Read the ${ref.backlog} board of ${ref.team}`,
          () => readBoard(ref),
          (result) => `"${result.board.name}", ${result.board.config.columns.length} columns, ${result.sprints.length} iterations`,
        );
      }

      return { checks, mappingHints, found: { azureDevOps: found } };
    },
  };
}
