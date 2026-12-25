/**
 * Turns what GitHub answers into sluis's own shapes: a Project's item into a work item, a
 * comment, a person (PLAN.md M34, "The first version"). No request is made here. What the API
 * answers, and what wasn't seen yet, is in docs/notes/github-api.md.
 */
import {
  personById,
  kindSchema,
  SOURCE_PREFIX,
  statusCategoryByName,
  USUAL_KINDS,
  type GithubMapping,
  type ItemComment,
  type ItemStatus,
  type Kind,
  type PersonSighting,
  type SyncedItem,
} from "@planner/core";
import { z } from "zod";

/** What an issue without a type is called, as the type's name: GitHub has no word of its own for it. */
export const NO_TYPE = "Issue";
/** What an item without a Status shows as its state, as GitHub's board heads that column. */
export const NO_STATUS = "No Status";

/** Text as a Project gives it: as written, and as HTML, which nothing here uses. */
const richText = z.looseObject({ raw: z.string() });

export const githubUserSchema = z.looseObject({
  login: z.string(),
  name: z.string().nullish(),
  /** The public email, when they chose to show one. */
  email: z.string().nullish(),
  /** "User" or "Organization". */
  type: z.string().nullish(),
});
export type GithubUser = z.infer<typeof githubUserSchema>;

const issueSchema = z.looseObject({
  /** The issue's own id, which GitHub's calls for a parent take instead of its number. */
  id: z.number().nullish(),
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullish(),
  /** "open" or "closed". */
  state: z.string(),
  /** "completed", "not_planned", "duplicate" or "reopened". */
  state_reason: z.string().nullish(),
  html_url: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  /** How many comments it has. */
  comments: z.number().nullish(),
  /** A label is an object; the reference allows a bare name too. */
  labels: z.array(z.union([z.string(), z.looseObject({ name: z.string().nullish() })])).nullish(),
  assignees: z.array(z.looseObject({ login: z.string() })).nullish(),
  type: z.looseObject({ name: z.string() }).nullish(),
  /** Where the parent is asked for, on an issue that is a sub-issue. Left out or null on one that isn't (docs/notes/github-api.md). */
  parent_issue_url: z.string().nullish(),
  /** The whole repository, in every item again. Only its name is used, and little more is kept. */
  repository: z.looseObject({ full_name: z.string() }),
});

const fieldValueSchema = z.looseObject({ id: z.number(), name: z.string(), data_type: z.string(), value: z.unknown() });

/** A Project's item. `content` is the issue, the pull request or the draft, and is read by what `content_type` says. */
const projectItemSchema = z.looseObject({
  id: z.number(),
  content_type: z.string(),
  content: z.unknown(),
  fields: z.array(fieldValueSchema).nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  archived_at: z.string().nullish(),
});

/** A single select's value: the option's id, as the field's list has it, and its name. */
const optionValueSchema = z.looseObject({ id: z.string(), name: richText });

export const projectFieldSchema = z.looseObject({
  id: z.number(),
  name: z.string(),
  data_type: z.string(),
  options: z.array(z.looseObject({ id: z.string(), name: richText })).nullish(),
});
export type ProjectField = z.infer<typeof projectFieldSchema>;

export const githubCommentSchema = z.looseObject({
  id: z.number(),
  body: z.string().nullish(),
  /** Null when the account was deleted. */
  user: z.looseObject({ login: z.string() }).nullish(),
  created_at: z.string(),
  updated_at: z.string().nullish(),
});

/** A person GitHub knows only by a login gets an id of their own, so they're never taken for somebody else (core's PersonSighting). */
const githubPersonId = (login: string) => `github-user:${login.toLowerCase()}`;

/** A GitHub account as the person the sync stores: by their public email when they show one, else by their login. */
export function githubPerson(user: GithubUser): PersonSighting {
  const email = user.email?.trim().toLowerCase();
  return { id: email || githubPersonId(user.login), name: user.name?.trim() || user.login, githubLogin: user.login };
}

/** A work item's id for an issue: `gh:owner/repo#12`. */
export const githubItemId = (repository: string, number: number) => `${SOURCE_PREFIX.github}:${repository}#${number}`;

/** `owner/repo#12` as its two parts, or undefined when it isn't one. */
export function parseIssueRef(externalId: string): { repository: string; number: number } | undefined {
  const match = /^([^/\s#]+\/[^/\s#]+)#(\d+)$/.exec(externalId);
  return match?.[1] && match[2] ? { repository: match[1], number: Number(match[2]) } : undefined;
}

/** An issue as another call names it, such as the answer to "which is its parent": its number, and its repository by its address in the API. */
export const issueRefSchema = z.looseObject({ number: z.number().int(), repository_url: z.string() });

/** `owner/repo` from a repository's address in the API, or undefined when it isn't one. */
export function repositoryOfUrl(url: string): string | undefined {
  return /^https:\/\/api\.github\.com\/repos\/([^/\s#?]+\/[^/\s#?]+)$/.exec(url)?.[1];
}

/**
 * What an issue's `parent_issue_url` says about its parent. GitHub's API description calls it
 * the "URL to get the parent issue", which reads two ways, and no issue of mine has one yet: the
 * parent's own address (`…/repos/acme/shop/issues/12`), which names the parent with no request,
 * or the call that answers with it (`…/issues/15/parent`), which is one request for the reader
 * to make. Anything else says nothing, and the parent stays unread.
 */
export function parentOfUrl(url: string | null | undefined): { id: string } | { ask: true } | undefined {
  if (!url) return undefined;
  const own = /^https:\/\/api\.github\.com\/repos\/([^/\s#?]+\/[^/\s#?]+)\/issues\/(\d+)$/.exec(url);
  if (own?.[1] && own[2]) return { id: githubItemId(own[1], Number(own[2])) };
  return /^https:\/\/api\.github\.com\/repos\/[^/\s#?]+\/[^/\s#?]+\/issues\/\d+\/parent$/.test(url) ? { ask: true } : undefined;
}

/** GitHub's web form saves a description with Windows' line ends, and the API as it was sent. One kind here, so an edit shows only what changed. */
const unixLines = (text: string) => text.replace(/\r\n?/g, "\n");

/**
 * The kind of an issue (choice 10): its type's, as Mapping names it, else as the type's own name
 * says (Bug, Feature, Epic, Story, Task); without a type, the first of its labels Mapping gives
 * a kind; else a task, GitHub's own first type.
 */
export function kindOf(type: string | undefined, labels: readonly string[], mapping: GithubMapping): Kind {
  if (type !== undefined) {
    const usual: Readonly<Record<string, Kind>> = USUAL_KINDS;
    const named = kindSchema.safeParse(type.trim().toLowerCase());
    return mapping.kinds[type] ?? usual[type] ?? (named.success ? named.data : "task");
  }
  for (const label of labels) {
    const kind = mapping.kindLabels[label];
    if (kind) return kind;
  }
  return "task";
}

/**
 * What an issue's state means. A closed issue is done whatever its Status says, and one closed
 * as not planned or as a duplicate is removed: it was never done. An open one is what its Status
 * option means, as Mapping says or its name does, and to do without one.
 */
export function statusOf(issue: { state: string; state_reason?: string | null | undefined }, option: string | undefined, mapping: GithubMapping): ItemStatus {
  if (issue.state === "closed") return issue.state_reason === "not_planned" || issue.state_reason === "duplicate" ? "removed" : "done";
  if (option === undefined) return "todo";
  return mapping.statuses[option] ?? statusCategoryByName(option);
}

export interface GithubMapContext {
  /** The Project the item is in, as its owner and number: "acme/1". */
  project: string;
  /** The Project's Status field, when it has one. */
  statusFieldId: number | undefined;
  mapping: GithubMapping;
  /** The person behind a login, when they were looked up. */
  person(login: string): PersonSighting | undefined;
  /**
   * The item's place in the Project's whole list, which is its rank. Undefined in a read of what
   * changed, where the list isn't whole: the stored rank stays (core's SyncedItem.rankUnread).
   */
  place: number | undefined;
}

/** A place in a Project's list as a rank: text that sorts as the number does. A Project holds at most 50,000 items. */
const rankOf = (place: number) => String(place).padStart(6, "0");

export type MappedItem =
  /** `askParent`: the issue is a sub-issue, and which issue its parent is has to be asked for (parentOfUrl). */
  | { is: "issue"; item: SyncedItem; repository: string; number: number; comments: number; askParent: boolean }
  /** A pull request, a draft or an archived item: left out, and counted (choice 2). */
  | { is: "left-out" };

/** Maps one item of a Project. Throws a ZodError when it isn't what's expected; the caller turns that into a skipped item. */
export function mapProjectItem(raw: unknown, context: GithubMapContext): MappedItem {
  const item = projectItemSchema.parse(raw);
  if (item.content_type !== "Issue" || item.archived_at) return { is: "left-out" };
  const issue = issueSchema.parse(item.content);

  const repository = issue.repository.full_name;
  const id = githubItemId(repository, issue.number);
  const values = Object.fromEntries((item.fields ?? []).map((field) => [String(field.id), field.value]));
  const statusValue = context.statusFieldId === undefined ? undefined : values[String(context.statusFieldId)];
  const option = statusValue === null || statusValue === undefined ? undefined : optionValueSchema.parse(statusValue).name.raw;

  const labels = (issue.labels ?? []).flatMap((label) => (typeof label === "string" ? [label] : label.name ? [label.name] : []));
  const type = issue.type?.name;
  const logins = (issue.assignees ?? []).map((assignee) => assignee.login);
  const people = logins.map((login) => context.person(login) ?? { id: githubPersonId(login), name: login, githubLogin: login });
  const first = people[0];
  const assignee = first ? personById(first.id, first.name) : undefined;

  // The item's own change time moves with its issue and with a field, a moment after the issue's. The later of the two is the whole item's.
  const updatedAt = new Date(Math.max(Date.parse(item.updated_at), Date.parse(issue.updated_at))).toISOString();
  const description = issue.body ? unixLines(issue.body) : undefined;
  const parent = parentOfUrl(issue.parent_issue_url);
  // The repository comes whole in every item: about 5 KB, of which this is what a reader of `raw` could want.
  const { id: repositoryId, name, full_name, private: isPrivate, html_url } = issue.repository as Record<string, unknown>;
  const kept = { ...item, content: { ...issue, repository: { id: repositoryId, name, full_name, private: isPrivate, html_url } }, values };

  return {
    is: "issue",
    repository,
    number: issue.number,
    comments: issue.comments ?? 0,
    askParent: parent !== undefined && "ask" in parent,
    item: {
      workItem: {
        id,
        kind: kindOf(type, labels, context.mapping),
        title: issue.title,
        ...(description?.trim() ? { description } : {}),
        status: statusOf(issue, option, context.mapping),
        ...(assignee ? { assignee } : {}),
        ...(parent && "id" in parent ? { parentId: parent.id } : {}),
        ...(context.place === undefined ? {} : { rank: rankOf(context.place) }),
        labels,
        createdAt: new Date(issue.created_at).toISOString(),
        updatedAt,
        source: {
          system: "github",
          project: context.project,
          externalId: `${repository}#${issue.number}`,
          url: issue.html_url,
          type: type ?? NO_TYPE,
          state: option ?? NO_STATUS,
          revision: updatedAt,
        },
      },
      relations: [],
      raw: kept,
      people,
      sprints: [],
      ...(context.place === undefined ? { rankUnread: true as const } : {}),
    },
  };
}

/** An issue's comments as the domain has them, oldest first. They're Markdown already. */
export function mapGithubComments(list: readonly z.output<typeof githubCommentSchema>[], itemId: string, person: (login: string) => PersonSighting | undefined): ItemComment[] {
  return list
    .map((comment): ItemComment => {
      const login = comment.user?.login;
      const author = login ? (person(login) ?? { id: githubPersonId(login), name: login }) : undefined;
      const createdAt = new Date(comment.created_at).toISOString();
      const updatedAt = comment.updated_at ? new Date(comment.updated_at).toISOString() : createdAt;
      return {
        id: `${itemId}/${comment.id}`,
        itemId,
        ...(author ? { author: { id: author.id, name: author.name } } : {}),
        body: unixLines(comment.body ?? ""),
        createdAt,
        ...(updatedAt !== createdAt ? { updatedAt } : {}),
      };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
