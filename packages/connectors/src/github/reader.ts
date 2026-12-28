/**
 * Reads GitHub Projects (PLAN.md M34, "The first version"): the issues in each connected
 * Project, with their Status there. Used by the worker. Only reads: this client has no POST it
 * allows, and http.ts gives it no other way to change anything. REST alone, no GraphQL.
 *
 * What the API answers is in docs/notes/github-api.md. An issue's parent is read from the issue
 * itself, as the API's description has it and no issue of mine has shown yet. Not read yet, each
 * a step of its own: an issue's links, the Project's own fields beyond Status, and iterations as
 * sprints.
 *
 * GitHub's writer (writer.ts) reads through this too, with the write token: one item by its id
 * in its Project, the Project's path and its Status field (GithubReader).
 */
import { errorText, statusCategoryByName, type BoardSnapshot, type GithubMapping, type ItemComment, type ItemPage, type PersonSighting, type SkippedItem, type StatusCategory, type SyncedItem, type ToolCatalog, type TypeSnapshot } from "@planner/core";
import { z } from "zod";
import { createHttpClient, createLimiter, once, type FetchLike } from "../http";
import { checkList, plainMappingError, type Discovery, type ToolReader } from "../reader";
import { githubCommentSchema, githubItemId, githubPerson, githubUserSchema, issueRefSchema, kindOf, mapGithubComments, mapProjectItem, NO_STATUS, NO_TYPE, parseIssueRef, projectFieldSchema, repositoryOfUrl, type ProjectField } from "./map";

export interface GithubReaderOptions {
  /** The connection's name: what's read is stored as its. A GitHub id says no connection (core's ids.ts). */
  connection: string;
  token: string;
  /** The Projects to read, each as its owner and number: "acme/1". */
  projects: readonly string[];
  mapping: GithubMapping;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Names the token in error messages. The read token unless the api reads with its write token. */
  tokenName?: string;
}

export const GITHUB_API = "https://api.github.com";
/** The version of the REST API these calls were read in (docs/notes/github-api.md). */
const API_VERSION = "2026-03-10";
/** What every call to GitHub says of itself, a read or a change, beside its token. */
export const GITHUB_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": API_VERSION, "user-agent": "sluis" } as const;

/** What GitHub's writer reads beside what the sync does. */
export interface GithubReader extends ToolReader {
  /** One item of a Project by the item's own id there, as the sync reads it, without a rank. Null when the Project doesn't hold it. */
  readProjectItem(project: string, itemId: number): Promise<SyncedItem | null>;
  /** A Project's path in the API: an organization's or a person's. */
  projectPath(project: string): Promise<string>;
  /** The Project's Status field with its options, or undefined when it has none. */
  statusField(project: string): Promise<ProjectField | undefined>;
}
const PAGE = 100;
/** Issues whose comments are read at once, out of a page. */
const COMMENT_READS = 4;

const projectSchema = z.looseObject({ number: z.number(), title: z.string() });
const issueTypesSchema = z.array(z.looseObject({ name: z.string(), is_enabled: z.boolean().nullish() }));
const listSchema = z.array(z.unknown());
/** What the type counts need of an item, and no more. */
const countedSchema = z.looseObject({
  content_type: z.string(),
  archived_at: z.string().nullish(),
  content: z.looseObject({ type: z.looseObject({ name: z.string() }).nullish() }).nullish(),
});

/** "acme/1" as its owner and number. The settings page checks it when it's saved; a reader is never built on another shape. */
export function parseProjectRef(project: string): { owner: string; number: number } {
  const match = /^([A-Za-z0-9][A-Za-z0-9-]*)\/(\d+)$/.exec(project);
  if (!match?.[1] || !match[2]) throw new Error(`"${project}" isn't a GitHub Project as sluis names one: its owner and number, such as acme/1.`);
  return { owner: match[1], number: Number(match[2]) };
}

/** The board a Project is: one for each, by the Project's own name. */
export const githubBoardId = (project: string) => `gh:${project}`;

/** The day before a moment, as the Project's filter takes a day: the filter knows no time of day, and a day early loses nothing. */
function dayBefore(moment: Date): string {
  return new Date(moment.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const encode = encodeURIComponent;

export function createGithubReader(options: GithubReaderOptions): GithubReader {
  const { projects, mapping } = options;
  const now = options.now ?? (() => new Date());
  const client = createHttpClient({
    tool: "GitHub",
    baseUrl: GITHUB_API,
    authorization: `Bearer ${options.token}`,
    tokenName: options.tokenName ?? "the read token",
    addressName: "the Project's owner and number",
    readOnlyPosts: [],
    headers: GITHUB_HEADERS,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  /** Every page of a list, in order. */
  async function* pages(path: string): AsyncGenerator<unknown[]> {
    let next: string | null = path;
    while (next !== null) {
      const page: { data: unknown[]; next: string | null } = await client.getPage(next, listSchema);
      yield page.data;
      next = page.next;
    }
  }

  // A Project is an organization's or a person's, and each has paths of its own. Asked once for each owner.
  const ownerOf = once((owner: string) =>
    client.get(`/users/${encode(owner)}`, githubUserSchema).then((account) => {
      const organization = account.type === "Organization";
      const kind = organization ? "orgs" : "users";
      return { path: `/${kind}/${encode(account.login)}`, web: `https://github.com/${kind}/${account.login}`, organization };
    }),
  );

  async function projectPath(project: string): Promise<string> {
    const { owner, number } = parseProjectRef(project);
    return `${(await ownerOf(owner)).path}/projectsV2/${number}`;
  }

  async function fieldsOf(project: string): Promise<ProjectField[]> {
    const fields: ProjectField[] = [];
    for await (const page of pages(`${await projectPath(project)}/fields?per_page=${PAGE}`)) fields.push(...z.array(projectFieldSchema).parse(page));
    return fields;
  }

  /** What a Status option means: as Mapping says, else as its name does. */
  const categoryOf = (option: string): StatusCategory => mapping.statuses[option] ?? statusCategoryByName(option);

  /** The field a Project's board goes by: the single select named Status, which every Project has until someone removes it. */
  const statusFieldOf = (fields: readonly ProjectField[]) => fields.find((field) => field.data_type === "single_select" && field.name === "Status");

  // People are known by a login alone in an issue. Their name, and their email when it's public, is one read each, once.
  // Somebody who can't be looked up keeps their login as their name: no reason to fail a read.
  const lookUp = once((login: string): Promise<PersonSighting | undefined> =>
    client
      .getOrNull(`/users/${encode(login)}`, githubUserSchema)
      .then((user) => (user ? githubPerson(user) : undefined))
      .catch(() => undefined),
  );

  const loginsIn = (raw: unknown): string[] => {
    const found = z.looseObject({ content: z.looseObject({ assignees: z.array(z.looseObject({ login: z.string() })).nullish() }).nullish() }).safeParse(raw);
    return found.success ? (found.data.content?.assignees ?? []).map((assignee) => assignee.login) : [];
  };

  async function commentsOf(repository: string, number: number, itemId: string): Promise<{ comments: ItemComment[]; people: PersonSighting[] }> {
    const list: z.output<typeof githubCommentSchema>[] = [];
    const [owner = "", name = ""] = repository.split("/");
    for await (const page of pages(`/repos/${encode(owner)}/${encode(name)}/issues/${number}/comments?per_page=${PAGE}`)) list.push(...z.array(githubCommentSchema).parse(page));
    const authors = new Map<string, PersonSighting>();
    for (const login of new Set(list.flatMap((comment) => (comment.user ? [comment.user.login] : [])))) {
      const person = await lookUp(login);
      if (person) authors.set(login, person);
    }
    return { comments: mapGithubComments(list, itemId, (login) => authors.get(login)), people: [...authors.values()] };
  }

  /** The parent of an issue, asked for: null when it has none, or when the answer doesn't say which issue it is. */
  async function parentOf(repository: string, number: number): Promise<string | null> {
    const [owner = "", name = ""] = repository.split("/");
    const parent = await client.getOrNull(`/repos/${encode(owner)}/${encode(name)}/issues/${number}/parent`, issueRefSchema);
    const parentRepository = parent ? repositoryOfUrl(parent.repository_url) : undefined;
    return parent && parentRepository ? githubItemId(parentRepository, parent.number) : null;
  }

  /** One page of a Project's items as the sync takes them. `place` is where the page starts in the whole list, or undefined when the list isn't whole. */
  async function mapPage(project: string, raws: readonly unknown[], statusFieldId: number | undefined, place: number | undefined, since: Date | null): Promise<Omit<ItemPage, "asOf">> {
    const known = new Map<string, PersonSighting>();
    for (const login of new Set(raws.flatMap(loginsIn))) {
      const person = await lookUp(login);
      if (person) known.set(login, person);
    }

    const items: SyncedItem[] = [];
    const skipped: SkippedItem[] = [];
    const withComments: { item: SyncedItem; repository: string; number: number }[] = [];
    const parentAsked: { item: SyncedItem; repository: string; number: number }[] = [];
    let ignored = 0;
    for (const [index, raw] of raws.entries()) {
      try {
        const mapped = mapProjectItem(raw, { project, statusFieldId, mapping, person: (login) => known.get(login), place: place === undefined ? undefined : place + index });
        if (mapped.is === "left-out") {
          ignored++;
          continue;
        }
        // The filter asks by the day, so it brings what changed earlier that day too: only what changed after the last read goes on.
        if (since !== null && Date.parse(mapped.item.workItem.updatedAt) <= since.getTime()) continue;
        items.push(mapped.item);
        if (mapped.askParent) parentAsked.push({ item: mapped.item, repository: mapped.repository, number: mapped.number });
        if (mapped.comments > 0) withComments.push({ item: mapped.item, repository: mapped.repository, number: mapped.number });
        else mapped.item.comments = [];
      } catch (error) {
        // An item that can't be read still exists: say which, by what can be read of it, so a full sync doesn't call it removed.
        const which = z.looseObject({ content: z.looseObject({ number: z.number(), repository: z.looseObject({ full_name: z.string() }) }) }).safeParse(raw);
        if (!which.success) throw new Error(plainMappingError("GitHub", error), { cause: error });
        const { number, repository } = which.data.content;
        skipped.push({ externalId: `${repository.full_name}#${number}`, itemId: githubItemId(repository.full_name, number), reason: plainMappingError("GitHub", error) });
      }
    }

    const limit = createLimiter(COMMENT_READS);
    // Only where the issue itself doesn't name its parent (map.ts, parentOfUrl): one request for each sub-issue.
    await Promise.all(
      parentAsked.map(({ item, repository, number }) =>
        limit(async () => {
          const parentId = await parentOf(repository, number);
          if (parentId) item.workItem.parentId = parentId;
        }),
      ),
    );
    await Promise.all(
      withComments.map(({ item, repository, number }) =>
        limit(async () => {
          const read = await commentsOf(repository, number, item.workItem.id);
          item.comments = read.comments;
          const seen = new Set(item.people.map((person) => person.id));
          item.people.push(...read.people.filter((person) => !seen.has(person.id)));
        }),
      ),
    );
    return { items, skipped, ignored };
  }

  async function me(): Promise<z.output<typeof githubUserSchema>> {
    return client.get("/user", githubUserSchema);
  }

  /**
   * The issue types an organization has. A person's repositories have GitHub's own three, which
   * REST doesn't list. The organization is there, as ownerOf found it, so a 404 is a token without
   * the scope: the only read here that needs read:org (docs/notes/github-api.md).
   */
  async function typeNames(project: string): Promise<string[]> {
    const { owner } = parseProjectRef(project);
    const found = await ownerOf(owner);
    if (!found.organization) return ["Task", "Bug", "Feature"];
    const types = await client.getOrNull(`${found.path}/issue-types`, issueTypesSchema);
    if (types === null) {
      throw new Error(
        `GitHub shows them only to a token with the scope read:org, and the read token doesn't seem to have it. On GitHub, under Settings, Developer settings, Personal access tokens, Tokens (classic), open the token, tick read:org and select Update token. It stays the same token, so nothing changes in sluis.`,
      );
    }
    return types.filter((type) => type.is_enabled !== false).map((type) => type.name);
  }

  return {
    system: "github",
    connection: options.connection,
    projects,
    projectPath,
    statusField: async (project) => statusFieldOf(await fieldsOf(project)),

    async readProjectItem(project: string, itemId: number): Promise<SyncedItem | null> {
      const status = statusFieldOf(await fieldsOf(project));
      const asked = status ? `?fields%5B%5D=${status.id}` : "";
      const raw = await client.getOrNull(`${await projectPath(project)}/items/${itemId}${asked}`, z.unknown());
      if (raw === null) return null;
      return (await mapPage(project, [raw], status?.id, undefined, null)).items[0] ?? null;
    },

    /**
     * Every item of the Project, in the Project's own order, which is each one's rank. Since a
     * moment: what the Project's filter says changed since the day before it, of which the items
     * changed after that moment go on, without a rank (the list isn't whole).
     */
    async *readItems(project: string, since: Date | null): AsyncIterable<ItemPage> {
      const path = await projectPath(project);
      const status = statusFieldOf(await fieldsOf(project));
      const asked = status ? `&fields%5B%5D=${status.id}` : "";
      const changed = since === null ? "" : `&q=${encode(`updated:>=${dayBefore(since)}`)}`;
      const asOf = now().toISOString();
      let place = 0;
      for await (const raws of pages(`${path}/items?per_page=${PAGE}${asked}${changed}`)) {
        yield { ...(await mapPage(project, raws, status?.id, since === null ? place : undefined, since)), asOf };
        place += raws.length;
      }
    },

    /** One issue of a connected Project by `owner/repo#12`, or null when no Project holds it any more. Its rank isn't read: the stored one stays. */
    async readItem(externalId: string): Promise<SyncedItem | null> {
      const ref = parseIssueRef(externalId);
      if (!ref) return null;
      for (const project of projects) {
        const status = statusFieldOf(await fieldsOf(project));
        const asked = status ? `&fields%5B%5D=${status.id}` : "";
        // The filter finds an issue by its repository and "#12" as words, which also finds one that mentions it: the exact one is picked out here.
        const filter = encode(`repo:${ref.repository} #${ref.number}`);
        for await (const raws of pages(`${await projectPath(project)}/items?per_page=${PAGE}${asked}&q=${filter}`)) {
          const page = await mapPage(project, raws, status?.id, undefined, null);
          const found = page.items.find((item) => item.workItem.source.externalId === externalId);
          if (found) return found;
        }
      }
      return null;
    },

    async readCatalog(): Promise<ToolCatalog> {
      const types: TypeSnapshot[] = [];
      const boards: BoardSnapshot[] = [];
      const errors: string[] = [];
      let boardsComplete = true;
      for (const project of projects) {
        try {
          const { owner, number } = parseProjectRef(project);
          const [info, fields, web] = await Promise.all([client.get(await projectPath(project), projectSchema), fieldsOf(project), ownerOf(owner).then((found) => found.web)]);
          const status = statusFieldOf(fields);
          const options = status?.options ?? [];
          const states = options.map((option) => ({ name: option.name.raw, category: categoryOf(option.name.raw) }));
          if (status) {
            boards.push({
              id: githubBoardId(project),
              source: "github",
              name: info.title,
              config: {
                tool: "github",
                project,
                field: { id: String(status.id), name: status.name },
                columns: options.map((option) => ({ name: option.name.raw, category: categoryOf(option.name.raw), optionId: option.id })),
                url: `${web}/projects/${number}`,
              },
            });
          } else {
            errors.push(`${project} has no Status field, so it has no board here. Add a single select named Status to the Project on GitHub.`);
          }
          // An item without a Status is to do, and shows as GitHub heads that column.
          const withNone = [...states, { name: NO_STATUS, category: "todo" as const }];
          let names: string[];
          try {
            names = await typeNames(project);
          } catch (error) {
            names = [];
            errors.push(`The issue types of ${project} couldn't be read: ${errorText(error)}`);
          }
          for (const name of [...names, NO_TYPE]) types.push({ source: "github", project, name, kind: kindOf(name === NO_TYPE ? undefined : name, mapping), states: withNone });
        } catch (error) {
          boardsComplete = false;
          errors.push(`${project} couldn't be read: ${errorText(error)}`);
        }
      }
      return { types, fields: [], boards, sprints: [], boardsComplete, errors };
    },

    /** Issues per type name, counted from the Project's list read again: GitHub has no count of a Project's items by type. */
    async countByType(project: string): Promise<Record<string, number>> {
      const counts: Record<string, number> = {};
      for await (const raws of pages(`${await projectPath(project)}/items?per_page=${PAGE}`)) {
        for (const raw of raws) {
          const item = countedSchema.parse(raw);
          if (item.content_type !== "Issue" || item.archived_at) continue;
          const name = item.content?.type?.name ?? NO_TYPE;
          counts[name] = (counts[name] ?? 0) + 1;
        }
      }
      return counts;
    },

    async whoAmI(): Promise<PersonSighting | undefined> {
      try {
        return githubPerson(await me());
      } catch {
        return undefined;
      }
    },

    async discover(): Promise<Discovery> {
      const { checks, check } = checkList();
      const statuses: string[] = [];
      const types: string[] = [];
      await check("Who the token is", me, (user) => `${user.login}${user.name ? ` (${user.name})` : ""}`);
      for (const project of projects) {
        const info = await check(`${project}: the Project`, async () => client.get(await projectPath(project), projectSchema), (found) => `"${found.title}"`);
        if (!info) continue;
        const fields = await check(`${project}: its fields`, () => fieldsOf(project), (found) => `${found.length} fields: ${found.map((field) => field.name).join(", ")}`);
        const status = fields ? statusFieldOf(fields) : undefined;
        const options = (status?.options ?? []).map((option) => option.name.raw);
        checks.push(
          status
            ? { label: `${project}: Status`, ok: true, detail: options.map((option) => `${option} (${categoryOf(option)})`).join(", ") }
            : { label: `${project}: Status`, ok: false, detail: "The Project has no single select named Status, so its items have no column. Add one on GitHub." },
        );
        for (const option of options) if (!statuses.includes(option)) statuses.push(option);
        const names = await check(`${project}: issue types`, () => typeNames(project), (found) => found.join(", ") || "none", "Issues are then read as tasks.");
        for (const name of names ?? []) if (!types.includes(name)) types.push(name);
        await check(`${project}: its items`, () => this.countByType(project), (counts) => {
          const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
          return `${total} issues: ${Object.entries(counts).map(([name, count]) => `${count} ${name}`).join(", ") || "none"}`;
        });
      }
      return { checks, found: { github: { statuses, types } } };
    },
  };
}
