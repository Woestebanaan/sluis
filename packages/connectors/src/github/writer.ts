/**
 * Writes to GitHub (PLAN.md M34, "Writing"). All write code lives in the writer.ts files, and
 * only apps/api/src/apply/** may import them (CLAUDE.md, hard rule 2).
 *
 * REST alone, as the reader: an issue's own fields in one edit of the issue, its Status as a
 * field of its item in the Project, its parent as a sub-issue of the parent, a comment, and a
 * new issue under a parent, added to the Project. It reads with the same write token, through
 * the reader, before and after each change. The calls are GitHub's API description's, read on
 * 2026-12-25 (docs/notes/github-api.md, "The calls a change makes"); none was seen answering
 * yet, which is for me to try from the app's window.
 *
 * Not from here, each refused in words: a delete and an attachment (choices 5 and 6), a card's
 * place in its column (GraphQL only), links, the Project's fields beyond Status, and a new issue
 * without a parent, whose repository the New item dialog doesn't ask for yet (choice 8).
 */
import { errorText, externalIdOf, type DraftTarget, type EditableFields, type GithubMapping, type SyncedItem } from "@planner/core";
import { z } from "zod";
import { createLimiter, describeFailure, isSuccess, limitWait, parseResponse, ToolRequestError, type FetchLike, type RequestParty } from "../http";
import { PartialWriteError, WriteRefusedError, type MoveTarget, type ToolWriter, type WriteContext, type WriteOutcome } from "../writing";
import { githubCommentSchema, mapGithubComments, NO_STATUS, NO_TYPE, parseIssueRef } from "./map";
import { createGithubReader, GITHUB_API, GITHUB_HEADERS } from "./reader";

export interface GithubWriterOptions {
  /** The connection it writes to, by its name: an item it reads back says it in its id. */
  connection: string;
  token: string;
  /** The Projects, each as its owner and number. An issue in none of them reads as gone, as it does for the sync. */
  projects: readonly string[];
  mapping: GithubMapping;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const TOKEN_NAME = "the write token";
const party: RequestParty = { tool: "GitHub", tokenName: TOKEN_NAME, addressName: "the Project's owner and number" };

/** A write that GitHub held back for a limit is tried again this many times. Nothing else is: see sendWrite. */
const WRITE_ATTEMPTS = 3;
const LONGEST_WAIT_MS = 60_000;

/** What a change needs of the item as the reader kept it (`raw`): the item's id in its Project, and the issue's own id and assignees. */
const keptSchema = z.looseObject({
  id: z.number(),
  content: z.looseObject({ id: z.number(), assignees: z.array(z.looseObject({ login: z.string() })).nullish() }),
});
const createdIssueSchema = z.looseObject({ id: z.number(), number: z.number().int() });
const addedItemSchema = z.looseObject({ id: z.number() });

/** The fields of an item this writer has no call for yet, by what the app calls them. */
const NOT_YET: Partial<Record<keyof EditableFields, string>> = {
  priority: "priority",
  sprintId: "iteration",
  points: "points",
  startDate: "start date",
  endDate: "end date",
};

const encode = encodeURIComponent;

/** `/repos/acme/shop/issues/12` for `acme/shop#12`. */
function issuePath(externalId: string): string {
  const ref = parseIssueRef(externalId);
  if (!ref) throw new WriteRefusedError(`"${externalId}" isn't a GitHub issue as this app names one, such as acme/shop#12.`);
  const [owner = "", name = ""] = ref.repository.split("/");
  return `/repos/${encode(owner)}/${encode(name)}/issues/${ref.number}`;
}

const ownerOf = (externalId: string) => externalId.split("/")[0] ?? "";

export function createGithubWriter(options: GithubWriterOptions): ToolWriter {
  const fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => new Date());
  // One change at a time per tool: a person clicks one thing at a time anyway.
  const limit = createLimiter(1);

  const reader = createGithubReader({
    connection: options.connection,
    token: options.token,
    projects: options.projects,
    mapping: options.mapping,
    tokenName: TOKEN_NAME,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...(options.now ? { now: options.now } : {}),
  });

  /**
   * Sends one change. Unlike a read, a write that fails on the way isn't tried again: a create
   * that timed out may still have happened, and sending it twice would make two. Only an answer
   * that says a limit is used up is waited out, because then GitHub did nothing.
   */
  async function sendWrite(method: "POST" | "PATCH" | "DELETE", path: string, body: unknown): Promise<Response> {
    return limit(async () => {
      for (let attempt = 1; ; attempt++) {
        let response: Response;
        try {
          response = await fetchFn(`${GITHUB_API}${path}`, {
            method,
            redirect: "manual",
            headers: { ...GITHUB_HEADERS, authorization: `Bearer ${options.token}`, "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          });
        } catch (error) {
          throw new ToolRequestError(
            `Couldn't reach GitHub for ${method} ${path} (${errorText(error)}). The change may or may not have been made: check the issue on GitHub before trying again.`,
            "GitHub",
            path,
          );
        }
        if ((response.status === 429 || response.status === 403) && attempt < WRITE_ATTEMPTS) {
          const wait = limitWait(response.headers, now().getTime()) ?? (response.status === 429 ? 2_000 * attempt : undefined);
          if (wait !== undefined && wait <= LONGEST_WAIT_MS) {
            await sleep(wait);
            continue;
          }
        }
        if (!isSuccess(response)) throw await describeFailure(party, response, path);
        return response;
      }
    });
  }

  const idOf = (item: SyncedItem) => item.workItem.source.externalId;

  function keptOf(item: SyncedItem) {
    const kept = keptSchema.safeParse(item.raw);
    if (!kept.success) throw new WriteRefusedError(`${idOf(item)} can't be changed: what GitHub answered for it lacks its ids. Sync it again, then try once more.`);
    return { itemId: kept.data.id, issueId: kept.data.content.id, logins: (kept.data.content.assignees ?? []).map((assignee) => assignee.login) };
  }

  async function freshItem(current: SyncedItem): Promise<SyncedItem> {
    const project = current.workItem.source.project;
    const item = await reader.readProjectItem(project, keptOf(current).itemId);
    if (!item) {
      throw new ToolRequestError(`GitHub took the change to ${idOf(current)}, but the issue can't be read back from ${project} now. It may have been taken out of the Project. Check it on GitHub.`, "GitHub", issuePath(idOf(current)));
    }
    return item;
  }

  function loginFor(personId: string, context: WriteContext): string {
    const person = context.person(personId);
    if (!person?.account) {
      const name = person?.name ?? personId;
      throw new WriteRefusedError(
        `${name} can't be assigned in GitHub: the sync has never seen them there, so there's no GitHub login to use. Assign them once on GitHub, and after the next sync it works from here too.`,
      );
    }
    return person.account;
  }

  /** Refuses the fields GitHub keeps in a Project's own fields, which aren't mapped yet. */
  function refuseUnmapped(fields: EditableFields): void {
    const asked = Object.entries(NOT_YET).flatMap(([name, word]) => (fields[name as keyof EditableFields] !== undefined ? [word] : []));
    if (asked.length === 0) return;
    throw new WriteRefusedError(
      `GitHub keeps ${asked.join(", ")} in a Project's own fields, which this app doesn't change yet. Take ${asked.length === 1 ? "it" : "them"} out of the draft, and set ${asked.length === 1 ? "it" : "them"} on GitHub.`,
    );
  }

  /** The value a Project's Status field takes for a state by its name: the option's id, or null for none. */
  async function statusValue(project: string, state: string): Promise<{ fieldId: number; value: string | null }> {
    const field = await reader.statusField(project);
    if (!field) throw new WriteRefusedError(`${project} has no Status field, so an issue has no status to set there. Add a single select named Status to the Project on GitHub.`);
    if (state === NO_STATUS) return { fieldId: field.id, value: null };
    const options = field.options ?? [];
    const option = options.find((candidate) => candidate.name.raw === state) ?? options.find((candidate) => candidate.name.raw.toLowerCase() === state.toLowerCase());
    if (!option) throw new WriteRefusedError(`${project} has no Status "${state}". It has: ${options.map((candidate) => candidate.name.raw).join(", ") || "none"}.`);
    return { fieldId: field.id, value: option.id };
  }

  async function setStatus(project: string, itemId: number, status: { fieldId: number; value: string | null }): Promise<void> {
    await sendWrite("PATCH", `${await reader.projectPath(project)}/items/${itemId}`, { fields: [{ id: status.fieldId, value: status.value }] });
  }

  /** The parent an issue is to get, read with its own id. Refused when GitHub wouldn't take it, or when it's nowhere this app reads. */
  async function parentFor(childId: string, parentItemId: string): Promise<{ externalId: string; issueId: number }> {
    const externalId = externalIdOf(parentItemId);
    if (!parseIssueRef(externalId)) throw new WriteRefusedError(`${parentItemId} isn't a GitHub issue, and a GitHub issue's parent has to be one.`);
    if (ownerOf(externalId).toLowerCase() !== ownerOf(childId).toLowerCase()) {
      throw new WriteRefusedError(`GitHub takes a sub-issue only under an issue of the same owner: ${childId} is ${ownerOf(childId)}'s and ${externalId} is ${ownerOf(externalId)}'s. Pick a parent among ${ownerOf(childId)}'s issues.`);
    }
    const parent = await reader.readItem(externalId);
    if (!parent) throw new WriteRefusedError(`${externalId} isn't in a Project this app reads any more, so it can't be made a parent from here. Nothing was changed.`);
    return { externalId, issueId: keptOf(parent).issueId };
  }

  /** The issue's own fields as one edit of the issue takes them. Empty when none of them is asked. */
  function issueEdit(current: SyncedItem, fields: EditableFields, context: WriteContext): Record<string, unknown> {
    const edit: Record<string, unknown> = {};
    if (fields.title !== undefined) edit.title = fields.title;
    if (fields.description !== undefined) edit.body = fields.description;
    if (fields.labels !== undefined) edit.labels = fields.labels;
    if (fields.type !== undefined && fields.type !== current.workItem.source.type) edit.type = fields.type === NO_TYPE ? null : fields.type;
    if (fields.assigneeId !== undefined) {
      // Only the first assignee shows here (choice 4): that one is replaced, and the others stay.
      const others = keptOf(current).logins.slice(1);
      const login = fields.assigneeId === null ? undefined : loginFor(fields.assigneeId, context);
      edit.assignees = login === undefined ? others : [login, ...others.filter((other) => other.toLowerCase() !== login.toLowerCase())];
    }
    return edit;
  }

  return {
    system: "github",
    connection: options.connection,

    readItem: (externalId) => reader.readItem(externalId),

    /**
     * Up to three writes, in this order: the issue's own fields, its Status in the Project, its
     * parent. Everything that can be refused here is looked up before the first is sent; one
     * that GitHub refuses after another landed is a partial write, with the issue as it is now.
     */
    async update(current, fields, context): Promise<WriteOutcome> {
      refuseUnmapped(fields);
      const id = idOf(current);
      const { itemId, issueId } = keptOf(current);
      const project = current.workItem.source.project;

      const edit = issueEdit(current, fields, context);
      const status = fields.state !== undefined && fields.state !== current.workItem.source.state ? await statusValue(project, fields.state) : undefined;
      const was = current.workItem.parentId;
      const wanted = fields.parentId !== undefined && fields.parentId !== (was ?? null) ? fields.parentId : undefined;
      const parent = typeof wanted === "string" ? await parentFor(id, wanted) : undefined;

      const done: string[] = [];
      const step = async (name: string, send: () => Promise<unknown>) => {
        try {
          await send();
        } catch (error) {
          if (done.length === 0) throw error;
          throw new PartialWriteError(`Saved on ${id}: ${done.join(", ")}. GitHub refused ${name}: ${errorText(error)}`, await freshItem(current).catch(() => null), { edited: done });
        }
        done.push(name);
      };

      const edited = Object.keys(edit);
      if (edited.length > 0) await step(edited.join(", "), () => sendWrite("PATCH", issuePath(id), edit));
      if (status) await step("the status", () => setStatus(project, itemId, status));
      if (parent) await step("the parent", () => sendWrite("POST", `${issuePath(parent.externalId)}/sub_issues`, { sub_issue_id: issueId, replace_parent: true }));
      else if (wanted === null && was) await step("the parent", () => sendWrite("DELETE", `${issuePath(externalIdOf(was))}/sub_issue`, { sub_issue_id: issueId }));

      return {
        item: done.length > 0 ? await freshItem(current) : current,
        response: { edited, ...(status ? { status: fields.state } : {}), ...(wanted !== undefined ? { parent: parent?.externalId ?? null } : {}) },
      };
    },

    /** A card moved to another column sets the Project's Status and nothing else: closing the issue is left to the Project's own workflows (choice 9). */
    async move(current, target: MoveTarget): Promise<WriteOutcome> {
      const { config } = target.board;
      if (config.tool !== "github") throw new WriteRefusedError(`${target.board.name} isn't a GitHub Project.`);
      const column = config.columns.find((candidate) => candidate.name === target.column);
      if (!column) throw new WriteRefusedError(`${target.board.name} has no column ${target.column}. The next sync refreshes the Project's columns.`);
      if (current.workItem.source.state === column.name) return { item: current, response: { unchanged: true } };
      await setStatus(config.project, keptOf(current).itemId, { fieldId: Number(config.field.id), value: column.optionId });
      return { item: await freshItem(current), response: { status: column.name } };
    },

    async rank() {
      throw new WriteRefusedError("A card's place in its column can't be changed in a GitHub Project from this app yet. Move it on GitHub; the next whole read brings the new order.");
    },

    /**
     * A new issue goes into its parent's repository, as a sub-issue of it, and into the Project.
     * Without a parent there's no repository to make it in, which the New item dialog doesn't ask
     * for yet (choice 8).
     */
    async create(target: DraftTarget, fields, context) {
      refuseUnmapped(fields);
      if (typeof fields.parentId !== "string") {
        throw new WriteRefusedError(
          "A new GitHub issue is made in a repository, and this app can't ask which one yet. Give it a parent, so it goes into its parent's repository, or make it on GitHub. Nothing was changed.",
        );
      }
      const parentExternalId = externalIdOf(fields.parentId);
      const parent = await parentFor(parentExternalId, fields.parentId);
      const status = fields.state !== undefined && fields.state !== NO_STATUS ? await statusValue(target.project, fields.state) : undefined;
      const login = typeof fields.assigneeId === "string" ? loginFor(fields.assigneeId, context) : undefined;
      const projectPath = await reader.projectPath(target.project);
      const repository = parseIssueRef(parentExternalId)?.repository ?? "";
      const [owner = "", name = ""] = repository.split("/");

      const path = `/repos/${encode(owner)}/${encode(name)}/issues`;
      const response = await sendWrite("POST", path, {
        title: fields.title,
        ...(fields.description ? { body: fields.description } : {}),
        ...(fields.labels?.length ? { labels: fields.labels } : {}),
        ...(login ? { assignees: [login] } : {}),
        ...(target.type === NO_TYPE ? {} : { type: target.type }),
        parent_issue_id: parent.issueId,
      });
      const created = await parseResponse("GitHub", response, path, createdIssueSchema);
      const externalId = `${repository}#${created.number}`;

      // From here the issue exists. What fails now must say so, or applying the draft again would make a second one.
      let itemId: number;
      try {
        const added = await sendWrite("POST", `${projectPath}/items`, { type: "Issue", id: created.id });
        itemId = (await parseResponse("GitHub", added, `${projectPath}/items`, addedItemSchema)).id;
      } catch (error) {
        throw new ToolRequestError(
          `Created ${externalId} on GitHub, but couldn't add it to ${target.project}: ${errorText(error)} Add it to the Project on GitHub, and discard this draft: applying it again would make a second issue.`,
          "GitHub",
          `${projectPath}/items`,
        );
      }
      const read = async () => {
        const item = await reader.readProjectItem(target.project, itemId);
        if (!item) throw new ToolRequestError(`Created ${externalId} on GitHub and added it to ${target.project}, but it can't be read back now. The next sync brings it. Discard this draft: applying it again would make a second issue.`, "GitHub", `${projectPath}/items/${itemId}`);
        return item;
      };
      if (status) {
        try {
          await setStatus(target.project, itemId, status);
        } catch (error) {
          throw new PartialWriteError(`Created ${externalId}, but couldn't set its status to ${fields.state}: ${errorText(error)}`, await read(), { created: externalId });
        }
      }
      return { item: await read(), response: { created: externalId, project: target.project } };
    },

    async delete(current) {
      throw new WriteRefusedError(`A GitHub issue isn't deleted from this app: on GitHub a delete is for good. Delete ${idOf(current)} on GitHub, or close it there as not planned.`);
    },

    async addLink() {
      throw new WriteRefusedError("Links between GitHub issues aren't read or changed by this app yet. Add the link on GitHub.");
    },

    async removeLink() {
      throw new WriteRefusedError("Links between GitHub issues aren't read or changed by this app yet. Remove the link on GitHub.");
    },

    // Markdown as it is: GitHub's comments are Markdown.
    async addComment(current, body): Promise<WriteOutcome> {
      const path = `${issuePath(idOf(current))}/comments`;
      const response = await sendWrite("POST", path, { body });
      const created = await parseResponse("GitHub", response, path, githubCommentSchema);
      const item = await freshItem(current);
      const itemId = item.workItem.id;
      const comment = item.comments?.find((candidate) => candidate.id === `${itemId}/${created.id}`) ?? mapGithubComments([created], itemId, () => undefined)[0];
      return { item, response: { comment: created.id }, ...(comment ? { comment } : {}) };
    },

    async addAttachment() {
      throw new WriteRefusedError("GitHub takes no file from this app: its API has no upload. Add the file to the issue on GitHub.");
    },
  };
}
