/**
 * Drafts as the app shows them (PLAN.md sections 9 and 15): with their words, and the
 * requests that make and edit them. None of these change a tool; applying is
 * POST /api/drafts/apply.
 */
import { z } from "zod";
import { draftAuthorSchema, draftOpInputSchema, draftOpSchema, draftStateSchema, sourceSchema, workItemSchema, type DraftOp } from "../schemas";
import { activityItemSchema } from "../views";

// ---------------------------------------------------------------------------
// Drafts with their words
// ---------------------------------------------------------------------------

export const draftEntrySchema = z.object({
  id: z.string(),
  batchId: z.string(),
  author: draftAuthorSchema,
  createdAt: z.string(),
  reason: z.string(),
  state: draftStateSchema,
  /** Why applying it failed, or why it's out of date. On an applied draft, a note about how it landed. */
  error: z.string().optional(),
  op: draftOpSchema,
  baseRevision: z.string().optional(),
  /** The change in words, as the activity says it. */
  summary: z.string(),
  /** Where it goes: a tool, or this app for its own links and decisions. */
  system: z.enum([...sourceSchema.options, "app"]),
  /** The item it's about. Missing for a new item, and for an item the sync no longer has. */
  item: activityItemSchema.optional(),
});
export type DraftEntry = z.infer<typeof draftEntrySchema>;

/** GET /api/drafts. `items` are the items the drafts name, without descriptions, for copying them as text. */
export const draftListSchema = z.object({
  drafts: z.array(draftEntrySchema),
  items: z.array(workItemSchema),
});
export type DraftList = z.infer<typeof draftListSchema>;

export const draftListParamsSchema = z.strictObject({
  /** Comma-separated. Default: open and failed, the drafts that wait for me. */
  state: z
    .string()
    .optional()
    .transform((value, context) => {
      if (!value) return undefined;
      const states = value.split(",").map((s) => s.trim()).filter(Boolean);
      const parsed = z.array(draftStateSchema).safeParse(states);
      if (!parsed.success) {
        context.addIssue({ code: "custom", message: `Use states from: ${draftStateSchema.options.join(", ")}.` });
        return z.NEVER;
      }
      return parsed.data;
    }),
  author: draftAuthorSchema.optional(),
  batch: z.string().min(1).optional(),
});

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const proposedDraftSchema = z.strictObject({
  /** A create's tempId is the api's to give (newItemId). */
  op: draftOpInputSchema,
  /** Why. Shown in the panel and in copied text. */
  reason: z.string().max(2_000).optional(),
});
/** A draft I make by hand, from a form: based on the revision the form showed, so a change since then is a conflict. */
const handDraftSchema = proposedDraftSchema.extend({ baseRevision: z.string().min(1).optional() });

/** POST /api/drafts: drafts I make by hand, kept for later. One batch. */
export const createDraftsRequestSchema = z.strictObject({
  drafts: z.array(handDraftSchema).min(1).max(50),
  summary: z.string().max(300).optional(),
});
export type CreateDraftsRequest = z.infer<typeof createDraftsRequestSchema>;

export const createDraftsResponseSchema = z.object({ batchId: z.string(), drafts: z.array(draftEntrySchema) });
export type CreateDraftsResponse = z.infer<typeof createDraftsResponseSchema>;

/** PATCH /api/drafts/:id. The op keeps its kind and its item. */
export const editDraftRequestSchema = z
  .strictObject({ op: draftOpInputSchema.optional(), reason: z.string().max(2_000).optional() })
  .refine((body) => body.op !== undefined || body.reason !== undefined, { error: "Send the changed op, the changed reason, or both." });
export type EditDraftRequest = z.infer<typeof editDraftRequestSchema>;

export const draftResponseSchema = z.object({ draft: draftEntrySchema });

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** Whether an edit keeps a draft what it was: the same kind of change, to the same item. */
export function editKeepsSubject(before: DraftOp, after: DraftOp): string | null {
  if (before.kind !== after.kind) return `This draft is a ${before.kind} change. Make a new draft for a ${after.kind} change instead.`;
  const subject = (op: DraftOp) => {
    switch (op.kind) {
      case "update":
      case "move":
      case "rank":
      case "delete":
        return op.itemId;
      // A draft item can change its tool, project and type until it's applied: it's still the same new item.
      case "create":
        return op.tempId;
      case "add-link":
      case "remove-link":
      case "local-link":
        return op.relation.from;
      case "duplicate-decision":
        return op.pairId;
    }
  };
  return subject(before) === subject(after) ? null : "An edit can't move a draft to another item. Discard it and make a new one.";
}

