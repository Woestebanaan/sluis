/**
 * Writes to Azure DevOps (PLAN.md section 8). All write code lives in the two
 * writer.ts files, and only apps/api/src/apply/** may import them (CLAUDE.md, hard
 * rule 2).
 *
 * Every change to an existing item is one JSON Patch that starts with a test of its
 * revision, so a change made in the tool in the meantime fails the write instead of
 * being overwritten. Details are in docs/notes/ado-write-api.md and ado-reorder.md.
 */
import { externalIdOf, midnightInTimeZone, relationKey, SETTINGS_MAPPING, type DraftTarget, type EditableFields, type Relation, type SyncedItem } from "@planner/core";
import { z } from "zod";
import type { AdoMapping } from "../config";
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
import { errorText } from "../reader";
import { PartialWriteError, WriteConflictError, WriteRefusedError, type AttachmentUpload, type MoveTarget, type RankTarget, type ToolWriter, type WriteContext } from "../writing";
import { markdownToHtml } from "./html";
import { createAdoReader } from "./reader";

export interface AdoWriterOptions {
  org: string;
  pat: string;
  /** Items outside these projects read as gone, as they do for the sync. */
  projects: readonly string[];
  mapping: AdoMapping;
  /** Each project's own fields as the catalog last kept them (PLAN.md M35), so the item read again after a change keeps their values. */
  ownFields?: OwnFields;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const TOKEN_NAME = "the write token";
const party: RequestParty = { tool: "Azure DevOps", tokenName: TOKEN_NAME, addressName: "the organization" };
const API = "api-version=7.1";
const WRITE_ATTEMPTS = 3;
const LONGEST_WAIT_MS = 60_000;

const DESCRIPTION = "System.Description";
const REPRO_STEPS = "Microsoft.VSTS.TCM.ReproSteps";
const PARENT_LINK = "System.LinkTypes.Hierarchy-Reverse";

/**
 * The link type to write on a link's `from` end, so the reader maps it back to the
 * same relation (see WORK_LINKS in map.ts). Azure DevOps adds the other end itself.
 */
const LINK_RELS: Partial<Record<Relation["type"], string>> = {
  blocks: "System.LinkTypes.Dependency-Forward",
  relates: "System.LinkTypes.Related",
  duplicates: "System.LinkTypes.Duplicate-Reverse",
  tests: "Microsoft.VSTS.Common.TestedBy-Reverse",
};

type PatchOp = { op: "add" | "remove" | "replace" | "test"; path: string; value?: unknown };

const createdSchema = z.looseObject({ id: z.number() });
/** The comments API is still a preview in 7.1 (docs/notes/comments.md). */
const COMMENTS_API = "api-version=7.1-preview.4";
/** The reference names a comment's id `id`, its own examples `commentId`. */
const commentCreatedSchema = z.looseObject({ id: z.number().nullish(), commentId: z.number().nullish() });
/** POST …/_apis/wit/attachments: the uploaded file, not yet on any item (docs/notes/attachments.md). */
const attachmentReferenceSchema = z.looseObject({ id: z.string(), url: z.string() });
const typeFieldsSchema = z.looseObject({ value: z.array(z.looseObject({ referenceName: z.string() })) });
const reorderSchema = z.looseObject({ value: z.array(z.looseObject({ id: z.number(), order: z.number().nullish() })).nullish() });

interface RawItem {
  fields: Record<string, unknown>;
  relations: { rel: string; url: string }[];
  multilineFieldsFormat: Record<string, string>;
}

function rawOf(item: SyncedItem): RawItem {
  const raw = (item.raw ?? {}) as Partial<RawItem>;
  return { fields: raw.fields ?? {}, relations: raw.relations ?? [], multilineFieldsFormat: raw.multilineFieldsFormat ?? {} };
}

const encode = encodeURIComponent;

export function createAdoWriter(options: AdoWriterOptions): ToolWriter {
  const { mapping, org } = options;
  const base = `https://dev.azure.com/${encode(org)}`;
  const authorization = basicAuth("", options.pat);
  const fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const limit = createLimiter(1);

  const reader = createAdoReader({
    org,
    pat: options.pat,
    projects: options.projects,
    mapping,
    tokenName: TOKEN_NAME,
    ...(options.ownFields ? { ownFields: options.ownFields } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
  const http = createHttpClient({
    tool: "Azure DevOps",
    baseUrl: base,
    authorization,
    tokenName: TOKEN_NAME,
    addressName: "the organization",
    readOnlyPosts: [],
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  /**
   * Sends one change. Not retried on failure, because a create that timed out may still
   * have happened. Only 429 is retried: then Azure DevOps did nothing.
   */
  async function sendWrite(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown, contentType = "application/json-patch+json"): Promise<Response> {
    return limit(async () => {
      for (let attempt = 1; ; attempt++) {
        let response: Response;
        try {
          response = await fetchFn(`${base}${path}`, {
            method,
            redirect: "manual",
            headers: { authorization, accept: "application/json", ...(body === undefined ? {} : { "content-type": contentType }) },
            // A file goes as its bytes; everything else as JSON.
            ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
            signal: AbortSignal.timeout(60_000),
          });
        } catch (error) {
          throw new ToolRequestError(
            `Couldn't reach Azure DevOps for ${method} ${path.split("?")[0]} (${errorText(error)}). The change may or may not have been made: check the item in Azure DevOps before trying again.`,
            "Azure DevOps",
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
        if (!isSuccess(response)) {
          const failure = await describeFailure(party, response, path.split("?")[0] ?? path);
          // The revision test failed: someone changed the item between our read and this write.
          if ((response.status === 400 || response.status === 409 || response.status === 412) && /\brev(ision)?\b/i.test(failure.toolSaid ?? "")) {
            throw new WriteConflictError(`Someone changed this item in Azure DevOps a moment ago, so nothing was written. Azure DevOps said: ${failure.toolSaid}`);
          }
          throw failure;
        }
        return response;
      }
    });
  }

  async function freshItem(id: string): Promise<SyncedItem> {
    const item = await reader.readItem(id);
    if (!item) {
      throw new ToolRequestError(
        `Azure DevOps took the change to #${id}, but it can't be read back now. It may have moved to a project that isn't among the connection's projects. Check it in Azure DevOps.`,
        "Azure DevOps",
        `/_apis/wit/workitems/${id}`,
      );
    }
    return item;
  }

  const typeFieldCache = new Map<string, Promise<Set<string>>>();
  /** The fields a work item type has, to know where its description and points go. */
  function typeFields(project: string, type: string): Promise<Set<string>> {
    const key = `${project}/${type}`;
    let cached = typeFieldCache.get(key);
    if (!cached) {
      cached = http
        .get(`/${encode(project)}/_apis/wit/workitemtypes/${encode(type)}/fields?${API}`, typeFieldsSchema)
        .then((list) => new Set(list.value.map((field) => field.referenceName)));
      cached.catch(() => typeFieldCache.delete(key));
      typeFieldCache.set(key, cached);
    }
    return cached;
  }

  /** Bugs keep their text in Repro Steps, which is what their form shows and what the reader reads first. */
  async function descriptionField(project: string, type: string, raw?: RawItem): Promise<string> {
    if (raw && REPRO_STEPS in raw.fields) return REPRO_STEPS;
    return (await typeFields(project, type)).has(REPRO_STEPS) ? REPRO_STEPS : DESCRIPTION;
  }

  /**
   * Writes a planning date to the field the item reads it from: the first of `names` it has a value
   * in, else the first its type has. Clearing removes every one of them that holds a value, so the
   * next read doesn't fall back to another (a Due Date behind a cleared Target Date).
   */
  async function setDay(ops: PatchOp[], names: readonly string[], day: string | null, word: string, project: string, type: string, raw?: RawItem): Promise<void> {
    const held = names.filter((name) => raw && typeof raw.fields[name] === "string" && raw.fields[name] !== "");
    if (day === null) {
      for (const name of held) ops.push({ op: "remove", path: `/fields/${name}` });
      return;
    }
    let field = held[0];
    if (!field) {
      const known = await typeFields(project, type);
      field = names.find((name) => known.has(name));
    }
    if (!field) {
      throw new WriteRefusedError(`${type} in ${project} has no field for ${word === "start date" ? "a start date" : "an end date"} (${names.join(", ")}), so Azure DevOps can't keep one. Its type's process would have to add the field.`);
    }
    ops.push({ op: "add", path: `/fields/${field}`, value: midnightInTimeZone(day, mapping.timeZone) });
  }

  /** The first of the mapping's story points fields this item or its type has. */
  async function pointsField(project: string, type: string, raw?: RawItem): Promise<string> {
    const present = mapping.storyPointsField.find((field) => raw && field in raw.fields);
    if (present) return present;
    const fields = await typeFields(project, type);
    const found = mapping.storyPointsField.find((field) => fields.has(field));
    if (!found) {
      throw new WriteRefusedError(
        `${type} in ${project} has none of the mapping's story points fields (${mapping.storyPointsField.join(", ")}). Add the one it has on ${SETTINGS_MAPPING}.`,
      );
    }
    return found;
  }

  function accountFor(personId: string, context: WriteContext): string {
    const person = context.person(personId);
    if (!person?.account) {
      throw new WriteRefusedError(
        `${person?.name ?? personId} can't be assigned in Azure DevOps: the sync has never seen them there, so there's no account to use. Assign them once in Azure DevOps, and after the next sync it works from here too.`,
      );
    }
    return person.account;
  }

  function iterationPath(sprintId: string | null, project: string): string {
    // The project's own name is its root iteration: no sprint.
    if (sprintId === null) return project;
    if (!sprintId.startsWith("ado:")) throw new WriteRefusedError(`${sprintId} isn't an Azure DevOps sprint. Pick one from this project.`);
    const path = externalIdOf(sprintId);
    if (path.split("\\")[0] !== project) throw new WriteRefusedError(`The sprint ${path} belongs to another project than ${project}.`);
    return path;
  }

  const workItemUrl = (id: string) => `${base}/_apis/wit/workItems/${encode(id)}`;

  /**
   * A file in this organization's attachment store, sometimes with a project's id before `_apis`,
   * at dev.azure.com or the older {org}.visualstudio.com. Shown inline in a description, as Azure
   * DevOps shows the images pasted into it; anything else stays a link (html.ts).
   */
  const ownAttachment = new RegExp(
    `^(?:${escapeRegExp(base)}|https://${escapeRegExp(encode(org))}\\.visualstudio\\.com)/(?:[^/?#]+/)?_apis/wit/attachments/[0-9A-Fa-f-]+(?:[?#]|$)`,
    "i",
  );
  const toHtml = (markdown: string) => markdownToHtml(markdown, { inlineImage: (url) => ownAttachment.test(url) });

  /** Puts a file in the project's attachment store. Nothing links to it yet. */
  async function upload(project: string, file: AttachmentUpload): Promise<{ id: string; url: string }> {
    const uploadPath = `/${encode(project)}/_apis/wit/attachments?fileName=${encode(file.name)}&${API}`;
    return parseResponse("Azure DevOps", await sendWrite("POST", uploadPath, file.content, "application/octet-stream"), uploadPath.split("?")[0] ?? uploadPath, attachmentReferenceSchema);
  }

  /**
   * JSON Patch operations for a set of fields. `raw` is the item as it is now; absent for a new item.
   * `type` is the type the item has once they're written: with a new one, its own fields hold the
   * description and points, whatever fields the item had under its old type.
   */
  async function fieldOps(project: string, type: string, fields: EditableFields, context: WriteContext, raw?: RawItem, newType = false): Promise<PatchOp[]> {
    const ops: PatchOp[] = [];
    const set = (field: string, value: unknown) => ops.push({ op: "add", path: `/fields/${field}`, value });
    const ownFields = newType ? undefined : raw;
    if (fields.title !== undefined) set("System.Title", fields.title);
    if (fields.description !== undefined) {
      const field = await descriptionField(project, type, ownFields);
      // A field someone switched to Markdown stays Markdown. Everything else is HTML.
      if (raw?.multilineFieldsFormat[field]?.toLowerCase() === "markdown") {
        set(field, fields.description);
        ops.push({ op: "add", path: `/multilineFieldsFormat/${field}`, value: "Markdown" });
      } else {
        set(field, toHtml(fields.description));
      }
    }
    if (fields.state !== undefined) set("System.State", fields.state);
    if (fields.assigneeId !== undefined) set("System.AssignedTo", fields.assigneeId === null ? "" : accountFor(fields.assigneeId, context));
    if (fields.priority !== undefined) set("Microsoft.VSTS.Common.Priority", fields.priority);
    if (fields.sprintId !== undefined) set("System.IterationPath", iterationPath(fields.sprintId, project));
    // Planning dates (docs/notes/dates.md): a day goes in as its midnight where dates are picked, as the form stores it.
    if (fields.startDate !== undefined) await setDay(ops, [mapping.startDateField], fields.startDate, "start date", project, type, ownFields);
    if (fields.endDate !== undefined) await setDay(ops, mapping.endDateFields, fields.endDate, "end date", project, type, ownFields);
    if (fields.labels !== undefined) {
      // `add` appends to the tags an item has (docs/notes/tags.md), so a list that takes their place is a
      // `replace`, and no tags at all a `remove`. An item without tags, or a new one, takes `add`.
      const tagged = typeof raw?.fields["System.Tags"] === "string" && raw.fields["System.Tags"].trim() !== "";
      if (fields.labels.length > 0) ops.push({ op: tagged ? "replace" : "add", path: "/fields/System.Tags", value: fields.labels.join("; ") });
      else if (tagged) ops.push({ op: "remove", path: "/fields/System.Tags" });
    }
    if (fields.points !== undefined) {
      if (fields.points !== null) set(await pointsField(project, type, ownFields), fields.points);
      else {
        // Clearing: only a points field the item has a value in. A type without one has nothing to clear.
        const present = raw ? mapping.storyPointsField.find((field) => field in raw.fields) : undefined;
        if (present) ops.push({ op: "remove", path: `/fields/${present}` });
      }
    }
    if (fields.parentId !== undefined) {
      const index = raw?.relations.findIndex((relation) => relation.rel === PARENT_LINK) ?? -1;
      if (index >= 0) ops.push({ op: "remove", path: `/relations/${index}` });
      if (fields.parentId !== null) {
        if (!fields.parentId.startsWith("ado:")) throw new WriteRefusedError("A parent has to be an Azure DevOps item too.");
        ops.push({ op: "add", path: "/relations/-", value: { rel: PARENT_LINK, url: workItemUrl(externalIdOf(fields.parentId)) } });
      }
    }
    return ops;
  }

  /**
   * A bug keeps its text in Repro Steps and most other types in Description. When the new type
   * keeps it elsewhere than the old one, the text goes along into the new type's field, so the form
   * in Azure DevOps shows what this app showed. What that field held, hidden under the old type
   * (a bug's Description can hold something old), stays in the item's history.
   */
  async function carriedDescription(project: string, oldType: string, newType: string, raw: RawItem): Promise<PatchOp[]> {
    const from = await descriptionField(project, oldType, raw);
    const to = await descriptionField(project, newType);
    const text = raw.fields[from];
    if (from === to || typeof text !== "string" || !text.trim() || raw.fields[to] === text) return [];
    const ops: PatchOp[] = [{ op: "add", path: `/fields/${to}`, value: text }];
    if (raw.multilineFieldsFormat[from]?.toLowerCase() === "markdown") ops.push({ op: "add", path: `/multilineFieldsFormat/${to}`, value: "Markdown" });
    return ops;
  }

  /** Patches an existing item, after a test of its revision. */
  async function patch(current: SyncedItem, ops: PatchOp[]): Promise<unknown> {
    const id = current.workItem.source.externalId;
    const response = await sendWrite("PATCH", `/_apis/wit/workitems/${encode(id)}?${API}`, [
      { op: "test", path: "/rev", value: Number(current.workItem.source.revision) },
      ...ops,
    ]);
    return { patched: id, rev: ((await response.json().catch(() => ({}))) as { rev?: unknown }).rev ?? null };
  }

  const idOf = (item: SyncedItem) => item.workItem.source.externalId;

  /** Where a link sits in the item's relations: removing one goes by its index. -1 when it's not there. */
  function relationIndex(current: SyncedItem, relation: Relation): number {
    const { relations } = rawOf(current);
    if (relation.type === "link") return relations.findIndex((link) => (link.rel === "Hyperlink" || link.rel === "ArtifactLink") && link.url === relation.to);
    // The reader mapped this item's links, and kept each one's own link type.
    const reported = current.relations.find((candidate) => relationKey(candidate) === relationKey(relation));
    if (!reported) return -1;
    const other = externalIdOf(reported.from === current.workItem.id ? reported.to : reported.from);
    return relations.findIndex((link) => link.rel === reported.source.rawType && link.url.match(/\/workItems\/(\d+)$/i)?.[1] === other);
  }

  return {
    system: "azure-devops",

    readItem: (externalId) => reader.readItem(externalId),

    async update(current, fields, context) {
      const { project, type: oldType } = current.workItem.source;
      const raw = rawOf(current);
      const { type: wanted, ...rest } = fields;
      if (wanted === undefined || wanted === oldType) {
        const ops = await fieldOps(project, oldType, rest, context, raw);
        if (ops.length === 0) return { item: current, response: { unchanged: true } };
        const response = await patch(current, ops);
        return { item: await freshItem(idOf(current)), response };
      }
      // A new type: the type and a state of it in one patch, as Microsoft's "Change work item type"
      // example sends them. Its state is the one drafted, or else the one it has, which validation
      // checked the new type has (typeChangeProblem; docs/notes/ado-write-api.md).
      const ops: PatchOp[] = [{ op: "add", path: "/fields/System.WorkItemType", value: wanted }];
      ops.push(...(await fieldOps(project, wanted, { ...rest, state: rest.state ?? current.workItem.source.state }, context, raw, true)));
      if (rest.description === undefined) ops.push(...(await carriedDescription(project, oldType, wanted, raw)));
      const response = await patch(current, ops);
      return { item: await freshItem(idOf(current)), response: { ...(response as object), type: { from: oldType, to: wanted } } };
    },

    async move(current, target: MoveTarget) {
      const { config } = target.board;
      if (config.tool !== "azure-devops") throw new WriteRefusedError(`${target.board.name} isn't an Azure DevOps board.`);
      const column = config.columns.find((candidate) => candidate.name === target.column);
      if (!column) throw new WriteRefusedError(`${target.board.name} has no column ${target.column}. The next sync refreshes the board's columns.`);

      // The column, and the state it stands for, in one patch. Azure DevOps keeps the two in step.
      const ops: PatchOp[] = [{ op: "add", path: `/fields/${config.fields.column}`, value: column.name }];
      const state = column.stateMappings[current.workItem.source.type];
      if (state && state !== current.workItem.source.state) ops.push({ op: "add", path: "/fields/System.State", value: state });
      if (column.isSplit && config.fields.done) ops.push({ op: "add", path: `/fields/${config.fields.done}`, value: false });
      const response = await patch(current, ops);
      return { item: await freshItem(idOf(current)), response };
    },

    async rank(current, target: RankTarget) {
      const board = target.board?.config;
      if (board?.tool !== "azure-devops") {
        throw new WriteRefusedError("Azure DevOps orders work items per team, so reordering works on a board. Drag the card on its board.");
      }
      if (!target.beforeId && !target.afterId) throw new WriteRefusedError("A new place in the order needs a card to go before or after.");
      // previousId is the item that ends up above, nextId the one below. 0 means the start or end of the list.
      const body = {
        ids: [Number(idOf(current))],
        previousId: target.afterId ? Number(externalIdOf(target.afterId)) : 0,
        nextId: target.beforeId ? Number(externalIdOf(target.beforeId)) : 0,
      };
      const path = `/${encode(board.project)}/${encode(board.team)}/_apis/work/workitemsorder?${API}`;
      const response = await sendWrite("PATCH", path, body, "application/json");
      const result = await parseResponse("Azure DevOps", response, path.split("?")[0] ?? path, reorderSchema);
      return { item: await freshItem(idOf(current)), response: { reordered: body, order: result.value?.[0]?.order ?? null } };
    },

    async create(target: DraftTarget, fields, context) {
      const { state, ...rest } = fields;
      // A new item starts empty, so clearing a field means leaving it out.
      const wanted = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== null)) as EditableFields;
      const ops = await fieldOps(target.project, target.type, wanted, context);
      const path = `/${encode(target.project)}/_apis/wit/workitems/$${encode(target.type)}?${API}`;
      const response = await sendWrite("POST", path, ops);
      const created = await parseResponse("Azure DevOps", response, path.split("?")[0] ?? path, createdSchema);
      const id = String(created.id);
      let item = await freshItem(id);
      if (state !== undefined && state !== item.workItem.source.state) {
        try {
          await patch(item, [{ op: "add", path: "/fields/System.State", value: state }]);
          item = await freshItem(id);
        } catch (error) {
          throw new PartialWriteError(`Created #${id}, but couldn't set its state to ${state}: ${errorText(error)}`, item, { created: id });
        }
      }
      return { item, response: { created: id } };
    },

    async delete(current) {
      const id = idOf(current);
      // Never with destroy=true: the item goes to the Recycle Bin and can be restored there.
      await sendWrite("DELETE", `/${encode(current.workItem.source.project)}/_apis/wit/workitems/${encode(id)}?${API}`);
      return { item: null, response: { deleted: id, recycleBin: true } };
    },

    async addLink(current, relation) {
      let value: { rel: string; url: string; attributes?: { comment: string } };
      if (relation.type === "link") {
        value = { rel: "Hyperlink", url: relation.to };
      } else {
        const rel = LINK_RELS[relation.type];
        if (!rel) throw new WriteRefusedError(`Azure DevOps has no "${relation.type}" link. Use "relates", or a link stored in this app.`);
        if (!relation.to.startsWith("ado:")) throw new WriteRefusedError("Azure DevOps can only link to its own work items. Add a web link instead.");
        value = { rel, url: workItemUrl(externalIdOf(relation.to)) };
      }
      if (relation.comment) value.attributes = { comment: relation.comment };
      const response = await patch(current, [{ op: "add", path: "/relations/-", value }]);
      const item = await freshItem(idOf(current));
      const stored = item.relations.find((candidate) => relationKey(candidate) === relationKey(relation));
      return { item, response, ...(stored ? { relation: stored } : {}) };
    },

    async removeLink(current, relation) {
      const index = relationIndex(current, relation);
      if (index < 0) return { item: current, response: { alreadyGone: true } };
      const response = await patch(current, [{ op: "remove", path: `/relations/${index}` }]);
      return { item: await freshItem(idOf(current)), response };
    },

    // As HTML, the way Azure DevOps' own editor stores comments, from the Markdown I wrote (docs/notes/comments.md).
    async addComment(current, body) {
      const id = idOf(current);
      const path = `/${encode(current.workItem.source.project)}/_apis/wit/workItems/${encode(id)}/comments?format=html&${COMMENTS_API}`;
      const response = await sendWrite("POST", path, { text: markdownToHtml(body) }, "application/json");
      const created = await parseResponse("Azure DevOps", response, path.split("?")[0] ?? path, commentCreatedSchema);
      const commentId = created.id ?? created.commentId;
      const item = await freshItem(id);
      const comment = commentId !== null && commentId !== undefined ? item.comments?.find((candidate) => candidate.id === `${item.workItem.id}/${commentId}`) : undefined;
      return { item, response: { comment: commentId ?? null }, ...(comment ? { comment } : {}) };
    },

    // Upload the file, then link it to the item as an AttachedFile relation (docs/notes/attachments.md).
    async addAttachment(current, file) {
      const id = idOf(current);
      const uploaded = await upload(current.workItem.source.project, file);
      // Without a revision test: a file doesn't depend on what the item looks like, so someone's
      // change since it was read isn't a conflict. An upload that never gets linked stays unseen.
      const linked = await sendWrite("PATCH", `/_apis/wit/workitems/${encode(id)}?${API}`, [{ op: "add", path: "/relations/-", value: { rel: "AttachedFile", url: uploaded.url } }]);
      const rev = ((await linked.json().catch(() => ({}))) as { rev?: unknown }).rev ?? null;
      const item = await freshItem(id);
      const attachment = item.attachments?.find((candidate) => candidate.id === `${item.workItem.id}/${uploaded.id}`);
      return { item, response: { attachment: uploaded.id, rev }, ...(attachment ? { attachment } : {}) };
    },

    async uploadImage(project, file) {
      const uploaded = await upload(project, file);
      return { url: uploaded.url, response: { attachment: uploaded.id } };
    },
  };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
