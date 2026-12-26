/**
 * What a writer looks like from the api's apply routes. Only types and errors live
 * here: the code that sends a change is in the two writer.ts files (CLAUDE.md, hard
 * rule 2), and the pretend tool in fake-tool.ts implements the same shape.
 */
import type { BoardSnapshot, DraftTarget, EditableFields, ItemAttachment, ItemComment, Relation, Source, SyncedItem } from "@planner/core";

/** What a writer needs to know about the people a change names. The api reads it from the database. */
export interface WriteContext {
  /**
   * A person by their id: their name, and their account in this tool (a Jira account
   * id, an Azure DevOps unique name). No account means the sync never saw them in this
   * tool, so they can't be assigned there.
   */
  person(id: string): { name: string; account?: string } | undefined;
}

export interface WriteOutcome {
  /** The item as the tool has it right after the change. Null after a delete. */
  item: SyncedItem | null;
  /** A short record of what the tool answered, for the audit trail. Never holds a token. */
  response: unknown;
  /** After adding a link: the link as the tool stored it, with its id where it has one, so it can be removed again. */
  relation?: Relation;
  /** After adding a comment: the comment as the tool stored it. */
  comment?: ItemComment;
  /** After attaching a file: the file as the tool stored it. */
  attachment?: ItemAttachment;
}

/** A file to attach, with its bytes, from the files this app keeps until they're sent. */
export interface AttachmentUpload {
  name: string;
  contentType: string;
  content: Uint8Array;
}

export interface MoveTarget {
  board: BoardSnapshot;
  /** The column's name on that board. */
  column: string;
}

export interface RankTarget {
  /** The card goes right before this one. Item id. */
  beforeId?: string;
  /** The card goes right after this one. Item id. */
  afterId?: string;
  /** The board the cards are on. Azure DevOps orders per team, and takes the team from here. */
  board?: BoardSnapshot;
}

export interface ToolWriter {
  readonly system: Source;
  /** The connection it writes through, by its name: what it reads back is stored under it. */
  readonly connection: string;
  /** The item as the tool has it right now, read with the write token. Null when it's gone or out of reach. */
  readItem(externalId: string): Promise<SyncedItem | null>;
  /** `current` is what readItem just returned, so the writer doesn't read it again. */
  update(current: SyncedItem, fields: EditableFields, context: WriteContext): Promise<WriteOutcome>;
  move(current: SyncedItem, target: MoveTarget): Promise<WriteOutcome>;
  rank(current: SyncedItem, target: RankTarget): Promise<WriteOutcome>;
  create(target: DraftTarget, fields: EditableFields & { title: string }, context: WriteContext): Promise<WriteOutcome & { item: SyncedItem }>;
  delete(current: SyncedItem): Promise<WriteOutcome>;
  /** `current` is the link's `from` end, where the link is written. */
  addLink(current: SyncedItem, relation: Relation): Promise<WriteOutcome>;
  removeLink(current: SyncedItem, relation: Relation): Promise<WriteOutcome>;
  /** Posts a comment in the item's discussion. `body` is Markdown; the writer turns it into the tool's format. */
  addComment(current: SyncedItem, body: string): Promise<WriteOutcome>;
  /** Attaches a file to the item. It doesn't depend on what the item looks like, so it never conflicts. */
  addAttachment(current: SyncedItem, file: AttachmentUpload): Promise<WriteOutcome>;
  /**
   * Stores an image for a description in the tool, in the project, without attaching it to an
   * item, and says where it is: the description the tool gets shows it from there. Only Azure
   * DevOps has a store for that; Jira's images belong to an issue, so it has none.
   */
  uploadImage?(project: string, file: AttachmentUpload): Promise<{ url: string; response: unknown }>;
}

/** Refused before anything was sent, because it can't work. The message says why and what to do. */
export class WriteRefusedError extends Error {
  override readonly name = "WriteRefusedError";
}

/** The tool says the item changed between our read and our write. The api treats it as a conflict. */
export class WriteConflictError extends Error {
  override readonly name = "WriteConflictError";
}

/**
 * Part of a change was made and part wasn't, such as fields saved but a status that
 * the workflow refused. `item` is the item as it is now, so the snapshot can follow.
 */
export class PartialWriteError extends Error {
  override readonly name = "PartialWriteError";
  constructor(
    message: string,
    readonly item: SyncedItem | null,
    readonly response: unknown,
  ) {
    super(message);
  }
}
