/**
 * Writes to Jira (PLAN.md section 8). All write code lives in the two writer.ts
 * files, and only apps/api/src/apply/** may import them (CLAUDE.md, hard rule 2).
 *
 * It reads with the same write token, through the reader, before and after each
 * change. Details checked against Atlassian's specs are in docs/notes/jira-write-api.md
 * and docs/notes/jira-links.md.
 */
import { errorText, externalIdOf, normalizeRelation, relationKey, SETTINGS_MAPPING, type DraftTarget, type EditableFields, type Priority, type Relation, type SyncedItem } from "@planner/core";
import { z } from "zod";
import type { JiraMapping } from "../config";
import {
  basicAuth,
  createHttpClient,
  createLimiter,
  describeFailure,
  isSuccess,
  parseResponse,
  parseRetryAfter,
  ToolRequestError,
  type FetchLike,
  type RequestParty,
} from "../http";
import type { OwnFields } from "../own-fields";
import { PartialWriteError, WriteRefusedError, type MoveTarget, type RankTarget, type ToolWriter, type WriteContext, type WriteOutcome } from "../writing";
import { markdownToAdf } from "./adf";
import { jiraAttachmentSchema } from "./map";
import { createJiraReader } from "./reader";

export interface JiraWriterOptions {
  /** The connection it writes to, by its name: an item it reads back says it in its id. */
  connection: string;
  baseUrl: string;
  email: string;
  token: string;
  /** Items outside these projects read as gone, as they do for the sync. */
  projects: readonly string[];
  mapping: JiraMapping;
  /** Each project's own fields as the catalog last kept them (PLAN.md M35), so the item read again after a change keeps their values. */
  ownFields?: OwnFields;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const TOKEN_NAME = "the write token";
const party: RequestParty = { tool: "Jira", tokenName: TOKEN_NAME, addressName: "the address" };

/** A write that Jira rate-limited is retried this many times. Nothing else is: see sendWrite. */
const WRITE_ATTEMPTS = 3;
const LONGEST_WAIT_MS = 60_000;

/** Our priorities as Jira's default scheme names them. The mapping's priority names can add others. */
const PRIORITY_NAMES: Record<Priority, string> = { 1: "Highest", 2: "High", 3: "Medium", 4: "Low" };

/** Jira's own link type names. Jira has no "tests" type unless a site adds one. */
const LINK_TYPE_NAMES: Partial<Record<Relation["type"], string>> = {
  blocks: "Blocks",
  duplicates: "Duplicate",
  relates: "Relates",
  clones: "Cloners",
};

/**
 * Which end of a new link Jira reads as the subject. Atlassian's reference calls the
 * outward issue "the from (outward) issue", but a real link says otherwise: on
 * 2026-11-08, `outwardIssue: SCRUM-4, inwardIssue: SCRUM-1` with type Blocks became
 * "SCRUM-1 blocks SCRUM-4". So `from blocks to` is sent with `from` as the inward issue.
 * The writer still reads every new link back, and undoes one that came out reversed
 * (docs/notes/jira-links.md).
 */
const FROM_IS_OUTWARD = false;

const transitionsSchema = z.looseObject({
  transitions: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      to: z.looseObject({ id: z.string(), name: z.string() }),
      isAvailable: z.boolean().nullish(),
    }),
  ),
});
type Transition = z.output<typeof transitionsSchema>["transitions"][number];

const createdSchema = z.looseObject({ id: z.string(), key: z.string() });
const remoteLinkSchema = z.looseObject({ id: z.number() });
const commentCreatedSchema = z.looseObject({ id: z.string() });
const remoteLinksSchema = z.array(z.looseObject({ id: z.number(), object: z.looseObject({ url: z.string().nullish() }).nullish() }));
const rankResultSchema = z.looseObject({
  entries: z.array(z.looseObject({ issueKey: z.string().nullish(), status: z.number(), errors: z.array(z.string()).nullish() })).default([]),
});
const statusIdSchema = z.looseObject({ fields: z.looseObject({ status: z.looseObject({ id: z.string() }) }) });

const encode = encodeURIComponent;

export function createJiraWriter(options: JiraWriterOptions): ToolWriter {
  const { mapping } = options;
  const base = options.baseUrl.replace(/\/+$/, "");
  const authorization = basicAuth(options.email, options.token);
  const fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // One change at a time per tool: a person clicks one thing at a time anyway.
  const limit = createLimiter(1);

  const reader = createJiraReader({
    connection: options.connection,
    baseUrl: options.baseUrl,
    email: options.email,
    token: options.token,
    projects: options.projects,
    mapping,
    boards: [],
    tokenName: TOKEN_NAME,
    ...(options.ownFields ? { ownFields: options.ownFields } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  const http = createHttpClient({
    tool: "Jira",
    baseUrl: options.baseUrl,
    authorization,
    tokenName: TOKEN_NAME,
    addressName: "the address",
    readOnlyPosts: [],
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  /**
   * Sends one change. Unlike a read, a write that fails on the way isn't tried again:
   * a create that timed out may still have happened, and sending it twice would make
   * two. Only 429 is retried, because then Jira did nothing.
   */
  async function sendWrite(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Response> {
    return limit(async () => {
      for (let attempt = 1; ; attempt++) {
        let response: Response;
        // A file goes as a multipart form, which sets its own content type, and Jira wants the
        // header that says it isn't a form from another site (docs/notes/attachments.md).
        const form = body instanceof FormData;
        try {
          response = await fetchFn(`${base}${path}`, {
            method,
            redirect: "manual",
            headers: {
              authorization,
              accept: "application/json",
              ...(body === undefined ? {} : form ? { "x-atlassian-token": "no-check" } : { "content-type": "application/json" }),
            },
            ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
            signal: AbortSignal.timeout(60_000),
          });
        } catch (error) {
          throw new ToolRequestError(
            `Couldn't reach Jira for ${method} ${path} (${errorText(error)}). The change may or may not have been made: check the item in Jira before trying again.`,
            "Jira",
            path,
          );
        }
        if (response.status === 429 && attempt < WRITE_ATTEMPTS) {
          const wait = parseRetryAfter(response.headers.get("retry-after"), Date.now()) ?? 2_000 * attempt;
          if (wait <= LONGEST_WAIT_MS) {
            await sleep(wait);
            continue;
          }
        }
        if (!isSuccess(response)) throw await describeFailure(party, response, path);
        return response;
      }
    });
  }

  async function freshItem(key: string): Promise<SyncedItem> {
    const item = await reader.readItem(key);
    if (!item) {
      throw new ToolRequestError(
        `Jira took the change to ${key}, but the issue can't be read back now. It may have moved to a project that isn't among the connection's projects. Check it in Jira.`,
        "Jira",
        `/rest/api/3/issue/${key}`,
      );
    }
    return item;
  }

  function priorityName(priority: Priority): string {
    const named = Object.entries(mapping.priorities).find(([, value]) => value === priority)?.[0];
    return named ?? PRIORITY_NAMES[priority];
  }

  function sprintNumber(sprintId: string): number {
    const value = Number(externalIdOf(sprintId));
    if (!sprintId.startsWith("jira:") || !Number.isInteger(value)) {
      throw new WriteRefusedError(`${sprintId} isn't a Jira sprint. Pick a sprint from a Jira board.`);
    }
    return value;
  }

  function accountFor(personId: string, context: WriteContext): string {
    const person = context.person(personId);
    if (!person?.account) {
      const name = person?.name ?? personId;
      throw new WriteRefusedError(
        `${name} can't be assigned in Jira: the sync has never seen them there, so there's no Jira account to use. Assign them once in Jira, and after the next sync it works from here too.`,
      );
    }
    return person.account;
  }

  /** Jira's field values for an edit or a create. Null clears a field. */
  function fieldValues(fields: Omit<EditableFields, "state">, context: WriteContext): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    if (fields.title !== undefined) values.summary = fields.title;
    if (fields.description !== undefined) values.description = markdownToAdf(fields.description);
    if (fields.assigneeId !== undefined) values.assignee = fields.assigneeId === null ? null : { accountId: accountFor(fields.assigneeId, context) };
    if (fields.priority !== undefined) values.priority = { name: priorityName(fields.priority) };
    if (fields.labels !== undefined) values.labels = fields.labels;
    if (fields.points !== undefined) values[mapping.storyPointsField] = fields.points;
    if (fields.sprintId !== undefined) values[mapping.sprintField] = fields.sprintId === null ? null : sprintNumber(fields.sprintId);
    if (fields.parentId !== undefined) values.parent = fields.parentId === null ? null : { key: externalIdOf(fields.parentId) };
    // Planning dates are plain days in Jira (docs/notes/dates.md). The start is a custom field the mapping names.
    if (fields.endDate !== undefined) values.duedate = fields.endDate;
    if (fields.startDate !== undefined) {
      if (!mapping.startDateField) {
        throw new WriteRefusedError(`Jira keeps a start date in a custom field, and the mapping doesn't name it yet. Fill in Jira's start date field on ${SETTINGS_MAPPING}.`);
      }
      values[mapping.startDateField] = fields.startDate;
    }
    return values;
  }

  async function transitionsOf(key: string): Promise<Transition[]> {
    const list = await http.get(`/rest/api/3/issue/${encode(key)}/transitions`, transitionsSchema);
    return list.transitions.filter((transition) => transition.isAvailable !== false);
  }

  /** The transition to a status by name. Says which ones the workflow does allow when there's none. */
  async function transitionTo(key: string, from: string, to: string): Promise<Transition> {
    const available = await transitionsOf(key);
    const found =
      available.find((transition) => transition.to.name === to) ??
      available.find((transition) => transition.to.name.toLowerCase() === to.toLowerCase());
    if (found) return found;
    const options = [...new Set(available.map((transition) => transition.to.name))];
    throw new WriteRefusedError(
      `Jira's workflow has no transition from ${from} to ${to}.${options.length > 0 ? ` From ${from} it can go to: ${options.join(", ")}.` : ""}`,
    );
  }

  async function runTransition(key: string, transition: Transition): Promise<void> {
    await sendWrite("POST", `/rest/api/3/issue/${encode(key)}/transitions`, { transition: { id: transition.id } });
  }

  const keyOf = (item: SyncedItem) => item.workItem.source.externalId;

  /** Fields and the status, on the issue as `current` has it. */
  async function editFields(current: SyncedItem, fields: Omit<EditableFields, "type">, context: WriteContext): Promise<WriteOutcome> {
    const key = keyOf(current);
    const { state, ...rest } = fields;
    // Clearing points an issue doesn't have would ask Jira for a field its screen may not have.
    if (rest.points === null && current.workItem.estimate?.points === undefined) delete rest.points;
    const values = fieldValues(rest, context);
    // Find the transition before writing anything, so the usual refusal leaves the issue as it was.
    const transition = state !== undefined && state !== current.workItem.source.state ? await transitionTo(key, current.workItem.source.state, state) : undefined;
    const edited = Object.keys(values);
    if (edited.length > 0) await sendWrite("PUT", `/rest/api/3/issue/${encode(key)}`, { fields: values });
    if (transition) {
      try {
        await runTransition(key, transition);
      } catch (error) {
        if (edited.length === 0) throw error;
        throw new PartialWriteError(`The other fields were saved, but Jira refused the status change: ${errorText(error)}`, await reader.readItem(key), { edited });
      }
    }
    return {
      item: await freshItem(key),
      response: { edited, ...(transition ? { transition: { id: transition.id, to: transition.to.name } } : {}) },
    };
  }

  /**
   * A new issue type, by an edit of the issue: Jira takes it when both types are subtasks or neither
   * is, and the new type's workflow has the issue's status. Then the other fields and the status go
   * as in any edit, on the issue as it is with its new type (docs/notes/jira-write-api.md).
   */
  async function changeType(current: SyncedItem, type: string, fields: Omit<EditableFields, "type">, context: WriteContext): Promise<WriteOutcome> {
    const key = keyOf(current);
    const from = current.workItem.source.type;
    const path = `/rest/api/3/issue/${encode(key)}`;
    try {
      await sendWrite("PUT", path, { fields: { issuetype: { name: type } } });
    } catch (error) {
      if (!(error instanceof ToolRequestError) || error.status === undefined || error.status >= 500) throw error;
      throw new ToolRequestError(
        `Jira didn't change ${key} from ${from} to ${type}: ${error.message} Jira changes the type here only when both types are subtasks or neither is, and ${type}'s workflow has the status ${current.workItem.source.state}. Otherwise change it in Jira with Move.`,
        "Jira",
        path,
        error.status,
        error.toolSaid,
      );
    }
    const retyped = { type: { from, to: type } };
    const rest = Object.fromEntries(Object.entries(fields).filter(([name, value]) => value !== undefined && !(name === "state" && value === current.workItem.source.state)));
    if (Object.keys(rest).length === 0) return { item: await freshItem(key), response: retyped };
    try {
      const outcome = await editFields(await freshItem(key), rest, context);
      return { ...outcome, response: { ...retyped, ...(outcome.response as object) } };
    } catch (error) {
      // Part of the rest may have landed too; the item read back says what it has now.
      const said = error instanceof PartialWriteError ? `${key} is a ${type} now. ${error.message}` : `${key} is a ${type} now, but the rest of the draft wasn't saved: ${errorText(error)}`;
      throw new PartialWriteError(said, error instanceof PartialWriteError && error.item ? error.item : await reader.readItem(key).catch(() => null), retyped);
    }
  }

  return {
    system: "jira",
    connection: options.connection,

    readItem: (externalId) => reader.readItem(externalId),

    async update(current, fields, context) {
      const { type, ...others } = fields;
      if (type !== undefined && type !== current.workItem.source.type) return changeType(current, type, others, context);
      return editFields(current, others, context);
    },

    async move(current, target: MoveTarget) {
      const key = keyOf(current);
      const { config } = target.board;
      if (config.tool !== "jira") throw new WriteRefusedError(`${target.board.name} isn't a Jira board.`);
      const column = config.columns.find((candidate) => candidate.name === target.column);
      if (!column) throw new WriteRefusedError(`${target.board.name} has no column ${target.column}. The next sync refreshes the board's columns.`);
      const statusId = statusIdSchema.safeParse(current.raw).data?.fields.status.id;
      if (statusId && column.statusIds.includes(statusId)) return { item: current, response: { unchanged: true } };

      // Jira stores no column: a card is in the column that holds its status.
      const available = await transitionsOf(key);
      const transition = column.statusIds.map((id) => available.find((candidate) => candidate.to.id === id)).find((found) => found !== undefined);
      if (!transition) {
        throw new WriteRefusedError(
          `Jira's workflow has no transition from ${current.workItem.source.state} to a status in the ${target.column} column. Move it in Jira through a status in between.`,
        );
      }
      await runTransition(key, transition);
      return { item: await freshItem(key), response: { transition: { id: transition.id, to: transition.to.name } } };
    },

    async rank(current, target: RankTarget) {
      const key = keyOf(current);
      const fieldId = Number(mapping.rankField.replace(/^customfield_/, ""));
      const body = {
        issues: [key],
        ...(target.beforeId ? { rankBeforeIssue: externalIdOf(target.beforeId) } : target.afterId ? { rankAfterIssue: externalIdOf(target.afterId) } : {}),
        ...(Number.isInteger(fieldId) ? { rankCustomFieldId: fieldId } : {}),
      };
      if (!target.beforeId && !target.afterId) throw new WriteRefusedError("A new place in the order needs a card to go before or after.");
      const response = await sendWrite("PUT", "/rest/agile/1.0/issue/rank", body);
      // 207 means "some worked": each issue has its own status.
      if (response.status === 207) {
        const result = await parseResponse("Jira", response, "/rest/agile/1.0/issue/rank", rankResultSchema);
        const failed = result.entries.find((entry) => entry.status < 200 || entry.status >= 300);
        if (failed) {
          throw new ToolRequestError(`Jira couldn't reorder ${key}: ${failed.errors?.join(" ") || `status ${failed.status}`}`, "Jira", "/rest/agile/1.0/issue/rank", failed.status);
        }
      }
      return { item: await freshItem(key), response: { ranked: body } };
    },

    async create(target: DraftTarget, fields, context) {
      const { state, title, ...rest } = fields;
      // A new issue starts empty, so clearing a field means leaving it out.
      const values = Object.fromEntries(Object.entries(fieldValues(rest, context)).filter(([, value]) => value !== null));
      const response = await sendWrite("POST", "/rest/api/3/issue", {
        fields: { project: { key: target.project }, issuetype: { name: target.type }, summary: title, ...values },
      });
      const created = await parseResponse("Jira", response, "/rest/api/3/issue", createdSchema);
      let item = await freshItem(created.key);
      if (state !== undefined && state !== item.workItem.source.state) {
        try {
          await runTransition(created.key, await transitionTo(created.key, item.workItem.source.state, state));
          item = await freshItem(created.key);
        } catch (error) {
          throw new PartialWriteError(`Created ${created.key}, but couldn't set its status to ${state}: ${errorText(error)}`, item, { created: created.key });
        }
      }
      return { item, response: { created: created.key } };
    },

    async delete(current) {
      const key = keyOf(current);
      // Without deleteSubtasks, Jira refuses an issue that has subtasks rather than deleting more than asked.
      await sendWrite("DELETE", `/rest/api/3/issue/${encode(key)}`);
      return { item: null, response: { deleted: key } };
    },

    // As ADF, from the Markdown I wrote, the way a description is written (docs/notes/comments.md).
    async addComment(current, body): Promise<WriteOutcome> {
      const key = keyOf(current);
      const response = await sendWrite("POST", `/rest/api/3/issue/${encode(key)}/comment`, { body: markdownToAdf(body) });
      const created = await parseResponse("Jira", response, "comment", commentCreatedSchema);
      const item = await freshItem(key);
      const comment = item.comments?.find((candidate) => candidate.id === `${item.workItem.id}/${created.id}`);
      return { item, response: { comment: created.id }, ...(comment ? { comment } : {}) };
    },

    // One file in a multipart form, as the field "file" (docs/notes/attachments.md).
    async addAttachment(current, file): Promise<WriteOutcome> {
      const key = keyOf(current);
      const form = new FormData();
      form.append("file", new Blob([file.content.slice()], { type: file.contentType }), file.name);
      const response = await sendWrite("POST", `/rest/api/3/issue/${encode(key)}/attachments`, form);
      const [created] = await parseResponse("Jira", response, "attachments", z.array(jiraAttachmentSchema));
      const item = await freshItem(key);
      const attachment = created ? item.attachments?.find((candidate) => candidate.id === `${item.workItem.id}/${created.id}`) : undefined;
      return { item, response: { attachment: created?.id ?? null }, ...(attachment ? { attachment } : {}) };
    },

    async addLink(current, relation): Promise<WriteOutcome> {
      const key = keyOf(current);
      if (relation.type === "link") {
        const response = await sendWrite("POST", `/rest/api/3/issue/${encode(key)}/remotelink`, {
          object: { url: relation.to, title: relation.comment || relation.to },
        });
        const created = await parseResponse("Jira", response, "remotelink", remoteLinkSchema);
        return {
          item: await freshItem(key),
          response: { remoteLink: created.id },
          relation: { ...relation, source: { system: "jira", rawType: "Remote link", linkId: String(created.id) } },
        };
      }

      const typeName = LINK_TYPE_NAMES[relation.type];
      if (!typeName) throw new WriteRefusedError(`Jira has no "${relation.type}" link type. Use "relates", or a link stored in this app.`);
      const from = externalIdOf(relation.from);
      const to = externalIdOf(relation.to);
      await sendWrite("POST", "/rest/api/3/issueLink", {
        type: { name: typeName },
        outwardIssue: { key: FROM_IS_OUTWARD ? from : to },
        inwardIssue: { key: FROM_IS_OUTWARD ? to : from },
      });

      // Jira doesn't answer with the new link. Reading it back gives its id, and shows its direction.
      const item = await freshItem(key);
      const expected = relationKey(normalizeRelation(relation));
      const stored = item.relations.find((candidate) => relationKey(candidate) === expected && candidate.source.rawType === typeName);
      if (stored) return { item, response: { linked: stored.source.linkId ?? null }, relation: stored };

      const reversed = item.relations.find(
        (candidate) => candidate.type === relation.type && candidate.from === relation.to && candidate.to === relation.from && candidate.source.linkId,
      );
      if (reversed?.source.linkId) {
        await sendWrite("DELETE", `/rest/api/3/issueLink/${encode(reversed.source.linkId)}`);
        throw new ToolRequestError(
          `Jira stored the link the other way round (${to} ${relation.type} ${from}), so it was removed again. Jira reads its link fields the other way from its documentation here: see docs/notes/jira-links.md to switch FROM_IS_OUTWARD.`,
          "Jira",
          "/rest/api/3/issueLink",
        );
      }
      return { item, response: { linked: null } };
    },

    async removeLink(current, relation) {
      const key = keyOf(current);
      if (relation.type === "link") {
        let id = relation.source.linkId;
        if (!id) {
          const links = await http.get(`/rest/api/3/issue/${encode(key)}/remotelink`, remoteLinksSchema);
          id = links.find((link) => link.object?.url === relation.to)?.id.toString();
        }
        if (!id) return { item: current, response: { alreadyGone: true } };
        await sendWrite("DELETE", `/rest/api/3/issue/${encode(key)}/remotelink/${encode(id)}`);
        return { item: await freshItem(key), response: { removedRemoteLink: id } };
      }

      const wanted = relationKey(relation);
      const id = relation.source.linkId ?? current.relations.find((candidate) => relationKey(candidate) === wanted)?.source.linkId;
      if (!id) return { item: current, response: { alreadyGone: true } };
      await sendWrite("DELETE", `/rest/api/3/issueLink/${encode(id)}`);
      return { item: await freshItem(key), response: { removedLink: id } };
    },
  };
}
