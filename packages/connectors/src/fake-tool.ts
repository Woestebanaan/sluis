/**
 * A pretend Jira or Azure DevOps that lives in memory (PLAN.md section 17). With
 * CONNECTORS_MODE=fixtures the api writes here instead of to a tool, and the browser
 * tests use it to drag, edit, create and delete without tokens.
 *
 * It starts from what the database holds, and behaves like the real tool where the
 * app can tell: each change gives a new revision, cards follow their state on the
 * board, and Jira refuses to jump from a to-do status straight to a done one, so the
 * error a workflow gives can be seen too. It sends nothing anywhere.
 */
import {
  normalizeRelation,
  relationKey,
  SOURCE_LABELS,
  SOURCE_SLOT,
  toolId,
  externalIdOf,
  type BoardSnapshot,
  type DraftTarget,
  type EditableFields,
  type ItemAttachment,
  type ItemComment,
  type Kind,
  type Placement,
  type Relation,
  type Source,
  type SyncedItem,
  type WorkflowState,
  type WorkItem,
} from "@planner/core";
import { PartialWriteError, WriteRefusedError, type AttachmentUpload, type ToolWriter, type WriteContext, type WriteOutcome } from "./writing";

/** An item's id in a pretend tool: of the connection under the tool's own name, which is the one the sample data is of. */
const pretendId = (system: Source, externalId: string): string => toolId(system, SOURCE_SLOT[system], externalId);

export interface FakeToolSeed {
  /** An item as the database holds it, its links, and where it sits on boards. Null when there's no such item. */
  load(itemId: string): Promise<{ item: WorkItem; relations: Relation[]; placements: Placement[]; comments?: ItemComment[]; attachments?: ItemAttachment[] } | null>;
  boards(): Promise<BoardSnapshot[]>;
  /** A type's kind and workflow states in a project. */
  typeInfo(project: string, type: string): Promise<{ kind: Kind; states: WorkflowState[] } | null>;
  now?: () => Date;
}

export interface FakeTool extends ToolWriter {
  /** Changes an item as if someone did it in the tool, so the app's next change to it is a conflict. */
  changeOutside(itemId: string, change: { title?: string; state?: string; labels?: string[] }): Promise<SyncedItem | null>;
}

interface FakeItem {
  workItem: WorkItem;
  /** Board id to column. Jira derives its column from the status instead. */
  columns: Map<string, { column: string }>;
  /** Its discussion, oldest first. */
  comments: ItemComment[];
  /** Its files, oldest first. The pretend tool keeps only their names. */
  attachments: ItemAttachment[];
}

const STATUS_PREFIX = "status:";

/** Jira's status id in the pretend tool: the sample boards list their statuses this way. */
const fakeStatusId = (state: string) => `${STATUS_PREFIX}${state}`;

/** The tools there's a pretend one of. GitHub's comes with its reader and writer (PLAN.md M34): its entry in WAYS then, and a case in each switch here. */
export type PretendSystem = Exclude<Source, "github">;

/** What the two pretend tools do differently, a tool at a time. */
interface PretendWays {
  /** The number its first new item gets, less one. */
  firstNumber: number;
  /** An item's own id: Jira's has its project's key, Azure DevOps' is a number. */
  externalId(project: string, number: number): string;
  url(project: string, externalId: string): string;
  /** An item's revision after a change at `at`: Jira's is when it changed, Azure DevOps counts. */
  revision(at: string, before: string | undefined): string;
  /** Why a state that isn't the type's is refused. */
  noSuchState(from: string, state: string, type: string): string;
  /** Why work can't go from to do straight to done, where the workflow has it start first; `next` is where it can go. */
  startsBeforeDone: ((from: string, state: string, next: readonly string[]) => string) | undefined;
  /** Why a type isn't changed, when the new type lacks the state the item would have: Jira keeps its status, Azure DevOps takes the state sent along. */
  typeNotChanged(type: string, now: string, sent: string | undefined, has: (state: string) => boolean): string | undefined;
  /** The kinds of link the tool doesn't have, each with what it says. */
  noLinkOf: Partial<Record<Relation["type"], string>>;
  /** Whether an attachment says its kind of file and who added it. */
  attachmentHasAuthor: boolean;
  /** Whether images for a description are kept in the project. */
  keepsImages: boolean;
  /** Whether a link gets an id of its own when it's made. */
  linksHaveIds: boolean;
}

const WAYS: Record<PretendSystem, PretendWays> = {
  jira: {
    firstNumber: 900,
    externalId: (project, number) => `${project}-${number}`,
    url: (_project, externalId) => `https://example.atlassian.net/browse/${externalId}`,
    revision: (at) => at,
    noSuchState: (from, state) => `Jira's workflow has no transition from ${from} to ${state}.`,
    // A typical Jira workflow: work starts before it can be done.
    startsBeforeDone: (from, state, next) => `Jira's workflow has no transition from ${from} to ${state}. From ${from} it can go to: ${next.join(", ")}.`,
    typeNotChanged: (type, now, _sent, has) => (has(now) ? undefined : `Jira didn't change the type: the workflow of ${type} doesn't have the status ${now}.`),
    noLinkOf: { tests: 'Jira has no "tests" link type. Use "relates", or a link stored in this app.' },
    attachmentHasAuthor: true,
    keepsImages: false,
    linksHaveIds: true,
  },
  "azure-devops": {
    firstNumber: 9000,
    externalId: (_project, number) => String(number),
    url: (project, externalId) => `https://dev.azure.com/example/${project}/_workitems/edit/${externalId}`,
    revision: (_at, before) => String(Number(before || "0") + 1),
    noSuchState: (_from, state, type) => `Azure DevOps refused the state ${state}: ${type} has no such state.`,
    startsBeforeDone: undefined,
    typeNotChanged: (type, now, sent, has) => (has(sent ?? now) ? undefined : `Azure DevOps refused the state ${sent ?? now}: ${type} has no such state.`),
    noLinkOf: {},
    attachmentHasAuthor: false,
    keepsImages: true,
    linksHaveIds: false,
  },
};

export function createFakeTool(system: PretendSystem, seed: FakeToolSeed): FakeTool {
  const ways = WAYS[system];
  const items = new Map<string, FakeItem>();
  const links = new Map<string, Relation>();
  const now = seed.now ?? (() => new Date());
  let lastTime = 0;
  let nextNumber = ways.firstNumber;
  let nextRemoteLink = 1;

  /** A moment later than any change before it, so revisions always move forward. */
  const tick = () => {
    lastTime = Math.max(now().getTime(), lastTime + 1);
    return new Date(lastTime).toISOString();
  };

  async function get(itemId: string): Promise<FakeItem | null> {
    const known = items.get(itemId);
    if (known) return known;
    const loaded = await seed.load(itemId);
    if (!loaded || loaded.item.status === "removed" || loaded.item.source.system !== system) return null;
    const item: FakeItem = {
      workItem: structuredClone(loaded.item),
      columns: new Map(loaded.placements.map((p) => [p.boardId, { column: p.column }])),
      comments: structuredClone(loaded.comments ?? []),
      attachments: structuredClone(loaded.attachments ?? []),
    };
    items.set(itemId, item);
    for (const relation of loaded.relations) {
      if (relation.source.system === system) links.set(relationKey(relation), relation);
    }
    return item;
  }

  async function toolBoards(): Promise<BoardSnapshot[]> {
    return (await seed.boards()).filter((board) => board.source === system);
  }

  /** The raw response a real tool would give, as far as the app reads it: what placements need. */
  function rawOf(item: FakeItem, boards: readonly BoardSnapshot[]): unknown {
    switch (system) {
      case "jira":
        return { fields: { status: { id: fakeStatusId(item.workItem.source.state), name: item.workItem.source.state } } };
      case "azure-devops":
        return adoRawOf(item, boards);
    }
  }

  function adoRawOf(item: FakeItem, boards: readonly BoardSnapshot[]): unknown {
    // The type too: a board shows only the types its columns map (placements.ts).
    const fields: Record<string, unknown> = { "System.WorkItemType": item.workItem.source.type };
    for (const board of boards) {
      if (board.config.tool !== "azure-devops") continue;
      const place = item.columns.get(board.id);
      if (!place) continue;
      fields[board.config.fields.column] = place.column;
    }
    return { fields };
  }

  async function synced(item: FakeItem): Promise<SyncedItem> {
    const relations = [...links.values()].filter((r) => r.from === item.workItem.id || r.to === item.workItem.id);
    const sprint = item.workItem.sprint;
    return {
      workItem: structuredClone(item.workItem),
      relations,
      raw: rawOf(item, await toolBoards()),
      people: [],
      sprints: sprint ? [{ id: sprint.id, source: system, name: sprint.name }] : [],
      comments: structuredClone(item.comments),
      attachments: structuredClone(item.attachments),
    };
  }

  /** A new revision, the way each tool counts them. */
  function touch(item: FakeItem): void {
    const at = tick();
    item.workItem.updatedAt = at;
    item.workItem.source.revision = ways.revision(at, item.workItem.source.revision);
  }

  async function setState(item: FakeItem, state: string): Promise<void> {
    const from = item.workItem.source.state;
    if (state === from) return;
    const info = await seed.typeInfo(item.workItem.source.project, item.workItem.source.type);
    const target = info?.states.find((s) => s.name === state);
    const known = info?.states.find((s) => s.name === from);
    if (info && !target) {
      throw new WriteRefusedError(ways.noSuchState(from, state, item.workItem.source.type));
    }
    if (ways.startsBeforeDone && known?.category === "todo" && target?.category === "done") {
      const next = info?.states.filter((s) => s.category === "in_progress").map((s) => s.name) ?? [];
      throw new WriteRefusedError(ways.startsBeforeDone(from, state, next));
    }
    item.workItem.source.state = state;
    if (target && target.category !== "removed") item.workItem.status = target.category;
    // Azure DevOps keeps the board column in step with the state.
    for (const board of await toolBoards()) {
      if (board.config.tool !== "azure-devops") continue;
      const column = board.config.columns.find((c) => c.stateMappings[item.workItem.source.type] === state);
      const place = item.columns.get(board.id);
      if (column && (place || board.config.project === item.workItem.source.project)) item.columns.set(board.id, { column: column.name });
    }
  }

  /** A new type, as the real tools take it: its kind comes along, and its state has to be one of the new type's. */
  async function setType(item: FakeItem, type: string, state: string | undefined): Promise<void> {
    const { project, type: from, state: now } = item.workItem.source;
    if (type === from) return;
    const info = await seed.typeInfo(project, type);
    if (!info) throw new WriteRefusedError(`${project} has no type ${type}.`);
    const has = (name: string) => info.states.length === 0 || info.states.some((s) => s.name === name);
    const refused = ways.typeNotChanged(type, now, state, has);
    if (refused) throw new WriteRefusedError(refused);
    item.workItem.source.type = type;
    item.workItem.kind = info.kind;
  }

  async function applyFields(item: FakeItem, fields: EditableFields, context: WriteContext): Promise<void> {
    const workItem = item.workItem;
    if (fields.type !== undefined) await setType(item, fields.type, fields.state);
    if (fields.title !== undefined) workItem.title = fields.title;
    if (fields.description !== undefined) {
      if (fields.description.trim()) workItem.description = fields.description;
      else delete workItem.description;
    }
    if (fields.assigneeId === null) delete workItem.assignee;
    else if (fields.assigneeId !== undefined) {
      const person = context.person(fields.assigneeId);
      if (!person) throw new WriteRefusedError(`There's no one called ${fields.assigneeId} to assign.`);
      workItem.assignee = { id: fields.assigneeId, name: person.name, ...(fields.assigneeId.includes("@") ? { email: fields.assigneeId } : {}) };
    }
    if (fields.priority !== undefined) workItem.priority = fields.priority;
    if (fields.labels !== undefined) workItem.labels = [...fields.labels];
    if (fields.points !== undefined) {
      const { points: _points, ...rest } = workItem.estimate ?? {};
      if (fields.points === null) {
        if (Object.keys(rest).length > 0) workItem.estimate = rest;
        else delete workItem.estimate;
      } else workItem.estimate = { ...rest, points: fields.points };
    }
    if (fields.sprintId === null) delete workItem.sprint;
    else if (fields.sprintId !== undefined) workItem.sprint = { id: fields.sprintId, name: externalIdOf(fields.sprintId).split("\\").at(-1) ?? fields.sprintId };
    if (fields.startDate === null) delete workItem.startDate;
    else if (fields.startDate !== undefined) workItem.startDate = fields.startDate;
    if (fields.endDate === null) delete workItem.endDate;
    else if (fields.endDate !== undefined) workItem.endDate = fields.endDate;
    if (fields.parentId === null) delete workItem.parentId;
    else if (fields.parentId !== undefined) {
      if (!(await get(fields.parentId))) throw new WriteRefusedError(`There's no item ${fields.parentId} in this tool to be the parent.`);
      workItem.parentId = fields.parentId;
    }
    if (fields.state !== undefined) await setState(item, fields.state);
  }

  /** A rank that sorts between two others. Azure DevOps ranks are numbers, Jira's are text. */
  function rankBetween(after?: string, before?: string): string {
    switch (system) {
      case "azure-devops": {
        const a = after !== undefined ? Number(after) : undefined;
        const b = before !== undefined ? Number(before) : undefined;
        if (a !== undefined && b !== undefined) return String((a + b) / 2);
        return String(a !== undefined ? a + 10 : (b ?? 0) - 10);
      }
      case "jira":
        return jiraRankBetween(after, before);
    }
  }

  function jiraRankBetween(after?: string, before?: string): string {
    if (after !== undefined) {
      const candidate = `${after}V`;
      return before === undefined || candidate < before ? candidate : `${after}0`;
    }
    const b = before ?? "0|i00000:";
    return `${b.slice(0, -1)}${String.fromCharCode(b.charCodeAt(b.length - 1) - 1)}z`;
  }

  async function existing(current: SyncedItem): Promise<FakeItem> {
    const item = await get(current.workItem.id);
    if (!item) throw new WriteRefusedError(`${current.workItem.id} isn't in the pretend tool any more.`);
    return item;
  }

  let nextComment = 1;
  let nextAttachment = 1;

  const tool: FakeTool = {
    system,
    connection: SOURCE_SLOT[system],

    async addComment(current, body) {
      const item = await existing(current);
      if (!body.trim()) throw new WriteRefusedError("A comment needs some text.");
      const comment: ItemComment = { id: `${item.workItem.id}/pretend-${nextComment++}`, itemId: item.workItem.id, author: { name: "You, in the pretend tool" }, body: body.trim(), createdAt: tick() };
      item.comments.push(comment);
      touch(item);
      return { item: await synced(item), response: { pretend: true, comment: comment.id }, comment };
    },

    // It keeps the file's name and size, not its bytes, and like a tool an admin set up, it
    // refuses some kinds of file: here, programs, so a refusal can be seen too.
    async addAttachment(current, file) {
      const item = await existing(current);
      if (/\.(exe|bat|cmd)$/i.test(file.name)) throw new WriteRefusedError(`The pretend ${SOURCE_LABELS[system]} doesn't take programs like ${file.name}.`);
      const number = nextAttachment++;
      const origin = new URL(item.workItem.source.url).origin;
      const attachment: ItemAttachment = {
        id: `${item.workItem.id}/pretend-${number}`,
        itemId: item.workItem.id,
        name: file.name,
        size: file.content.byteLength,
        ...(ways.attachmentHasAuthor ? { mimeType: file.contentType, author: { name: "You, in the pretend tool" } } : {}),
        url: `${origin}/pretend-attachments/${number}/${encodeURIComponent(file.name)}`,
        createdAt: tick(),
      };
      item.attachments.push(attachment);
      touch(item);
      return { item: await synced(item), response: { pretend: true, attachment: attachment.id }, attachment };
    },

    // Azure DevOps keeps images for descriptions in the project; Jira has no such store.
    ...(ways.keepsImages
      ? {
          async uploadImage(project: string, file: AttachmentUpload) {
            if (!file.contentType.startsWith("image/")) throw new WriteRefusedError(`The pretend Azure DevOps only takes images in a description, not ${file.name}.`);
            const number = nextAttachment++;
            return { url: `https://dev.azure.com/pretend/${encodeURIComponent(project)}/_apis/wit/attachments/pretend-${number}?fileName=${encodeURIComponent(file.name)}`, response: { pretend: true } };
          },
        }
      : {}),

    async readItem(externalId) {
      const item = await get(pretendId(system, externalId));
      return item ? synced(item) : null;
    },

    async update(current, fields, context) {
      const item = await existing(current);
      const before = structuredClone(item.workItem);
      try {
        await applyFields(item, fields, context);
      } catch (error) {
        item.workItem = before;
        throw error;
      }
      touch(item);
      return { item: await synced(item), response: { pretend: true, edited: Object.keys(fields) } };
    },

    async move(current, target) {
      const item = await existing(current);
      const { config } = target.board;
      const column = config.columns.find((c) => c.name === target.column);
      if (!column) throw new WriteRefusedError(`${target.board.name} has no column ${target.column}.`);
      switch (config.tool) {
        case "jira": {
          const statusId = (column as { statusIds?: string[] }).statusIds?.[0];
          const state = statusId?.startsWith(STATUS_PREFIX) ? statusId.slice(STATUS_PREFIX.length) : column.name;
          await setState(item, state);
          break;
        }
        case "azure-devops": {
          const state = config.columns.find((c) => c.name === target.column)?.stateMappings[item.workItem.source.type];
          if (state) await setState(item, state);
          item.columns.set(target.board.id, { column: target.column });
          break;
        }
        case "github":
          // The pretend tool is Jira and Azure DevOps (PretendSystem): it holds no GitHub board.
          throw new WriteRefusedError(`${target.board.name} is a GitHub Project, which the pretend tool doesn't have.`);
        default:
          config satisfies never;
      }
      touch(item);
      return { item: await synced(item), response: { pretend: true, column: target.column } };
    },

    async rank(current, target) {
      const item = await existing(current);
      const after = target.afterId ? (await get(target.afterId))?.workItem.rank : undefined;
      const before = target.beforeId ? (await get(target.beforeId))?.workItem.rank : undefined;
      if (after === undefined && before === undefined) throw new WriteRefusedError("The card to put it next to has no rank in the pretend tool.");
      item.workItem.rank = rankBetween(after, before);
      touch(item);
      return { item: await synced(item), response: { pretend: true, rank: item.workItem.rank } };
    },

    async create(target: DraftTarget, fields, context) {
      const info = await seed.typeInfo(target.project, target.type);
      if (!info) throw new WriteRefusedError(`${target.project} has no type ${target.type}.`);
      const externalId = ways.externalId(target.project, ++nextNumber);
      const id = pretendId(system, externalId);
      const at = tick();
      const first = info.states[0];
      const workItem: WorkItem = {
        id,
        kind: info.kind,
        title: fields.title,
        status: first && first.category !== "removed" ? first.category : "todo",
        labels: [],
        createdAt: at,
        updatedAt: at,
        source: {
          system,
          project: target.project,
          externalId,
          url: ways.url(target.project, externalId),
          type: target.type,
          state: first?.name ?? "New",
          revision: ways.revision(at, undefined),
        },
      };
      const item: FakeItem = { workItem, columns: new Map(), comments: [], attachments: [] };
      items.set(id, item);
      const { state, ...rest } = fields;
      await applyFields(item, rest, context);
      // A new item lands in the first column that takes its type, as on a real board.
      for (const board of await toolBoards()) {
        if (board.config.tool !== "azure-devops" || board.config.project !== target.project) continue;
        const column = board.config.columns.find((c) => c.stateMappings[target.type] === workItem.source.state);
        if (column) item.columns.set(board.id, { column: column.name });
      }
      if (state !== undefined) {
        try {
          await setState(item, state);
        } catch (error) {
          throw new PartialWriteError(`Created ${externalId}, but couldn't set its status to ${state}: ${(error as Error).message}`, await synced(item), { pretend: true });
        }
      }
      return { item: await synced(item), response: { pretend: true, created: externalId } };
    },

    async delete(current) {
      await existing(current);
      items.delete(current.workItem.id);
      for (const [key, relation] of links) if (relation.from === current.workItem.id || relation.to === current.workItem.id) links.delete(key);
      return { item: null, response: { pretend: true, deleted: current.workItem.source.externalId } };
    },

    async addLink(current, relation): Promise<WriteOutcome> {
      const item = await existing(current);
      if (relation.type !== "link" && !(await get(relation.to))) throw new WriteRefusedError(`There's no item ${relation.to} in this tool to link to.`);
      const noSuchLink = ways.noLinkOf[relation.type];
      if (noSuchLink) throw new WriteRefusedError(noSuchLink);
      const stored = normalizeRelation({
        ...relation,
        source: {
          system,
          rawType: relation.source.rawType,
          ...(ways.linksHaveIds ? { linkId: String(relation.type === "link" ? nextRemoteLink++ : 20_000 + nextRemoteLink++) } : {}),
        },
      });
      links.set(relationKey(stored), stored);
      touch(item);
      return { item: await synced(item), response: { pretend: true }, relation: stored };
    },

    async removeLink(current, relation) {
      const item = await existing(current);
      if (!links.delete(relationKey(relation))) return { item: await synced(item), response: { pretend: true, alreadyGone: true } };
      touch(item);
      return { item: await synced(item), response: { pretend: true } };
    },

    async changeOutside(itemId, change) {
      const item = await get(itemId);
      if (!item) return null;
      if (change.title !== undefined) item.workItem.title = change.title;
      if (change.labels !== undefined) item.workItem.labels = [...change.labels];
      if (change.state !== undefined) await setState(item, change.state);
      touch(item);
      return synced(item);
    },
  };
  return tool;
}
