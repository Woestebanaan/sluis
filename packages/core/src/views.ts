/**
 * What POST /api/views/resolve returns: a view's items in one piece, for the command menu and
 * the parent picker. The board pages from board-pages.ts, the graph from tree-pages.ts.
 */
import { z } from "zod";
import type { NativeBoard, Placement } from "./board";
import type { DuplicateCandidate } from "./duplicates";
import { changedBySchema, versionJobSchema } from "./jobs";
import { draftOpSchema, itemAttachmentSchema, itemCommentSchema, relationSchema, statusCategorySchema, workItemSchema, sourceSchema, type WorkItem } from "./schemas";

export const placementSchema = z.object({
  itemId: z.string(),
  boardId: z.string(),
  column: z.string(),
  doneHalf: z.boolean().optional(),
}) satisfies z.ZodType<Placement>;

export const nativeBoardSchema = z.object({
  id: z.string(),
  system: sourceSchema,
  name: z.string(),
  columns: z.array(z.object({ name: z.string(), category: statusCategorySchema })),
  url: z.string().optional(),
}) satisfies z.ZodType<NativeBoard>;

/** A duplicate pair by id, since the items themselves are already in the response. */
const candidateRefSchema = z.object({
  id: z.string(),
  aId: z.string(),
  bId: z.string(),
  score: z.number(),
  reasons: z.array(z.string()),
  /**
   * "confirmed": linked or decided as the same. "suggested": the judge thinks it may be, or,
   * before it has looked, the titles are very alike. "unjudged": found by a scan, waiting for the
   * judge (or without a chat model, never judged). "compared": judged and not suggested, shown
   * in an item's details so I can still decide.
   */
  status: z.enum(["confirmed", "suggested", "unjudged", "compared"]),
  /** Between the tools, within one tool, or within one project. */
  scope: z.enum(["between-tools", "same-tool", "same-project"]).optional(),
  /** Embedding similarity, when the nearest-neighbour search found the pair. */
  similarity: z.number().optional(),
  /** The AI judge's verdict, once it has looked at the pair. */
  verdict: z.enum(["duplicate", "overlap", "related", "different"]).optional(),
  confidence: z.number().optional(),
});
export type CandidateRef = z.infer<typeof candidateRefSchema>;

/** Back to full candidates, dropping any pair whose items aren't in the list. */
export function hydrateCandidates(refs: readonly CandidateRef[], items: readonly WorkItem[]): DuplicateCandidate[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return refs.flatMap(({ aId, bId, ...ref }) => {
    const a = byId.get(aId);
    const b = byId.get(bId);
    return a && b ? [{ ...ref, a, b }] : [];
  });
}

/** How drafts changed an item in a view with drafts on (drafts/overlay.ts). */
const draftMarkSchema = z.object({
  draftIds: z.array(z.string()),
  /** The fields drafts change. */
  changed: z.array(z.enum(["title", "description", "type", "state", "assigneeId", "priority", "sprintId", "labels", "points", "parentId", "startDate", "endDate", "column", "rank"])),
  /** A draft item: it doesn't exist in the tool yet. */
  isNew: z.boolean(),
  pendingDelete: z.boolean(),
});

/** An item in a view: as the tool has it, or with open drafts applied when the view asks. */
export const viewItemSchema = workItemSchema.extend({ draft: draftMarkSchema.optional() });
export type ViewItem = z.infer<typeof viewItemSchema>;

const common = {
  items: z.array(viewItemSchema),
  /** More items matched than the view's limit, so some aren't shown. */
  truncated: z.boolean(),
  limit: z.number(),
};

export const resolvedViewSchema = z.discriminatedUnion("view", [
  /** The graph is a tree of parents, which the items carry themselves. */
  z.object({ view: z.literal("graph"), ...common }),
  z.object({ view: z.literal("list"), ...common }),
]);
export type ResolvedView = z.infer<typeof resolvedViewSchema>;

// ---------------------------------------------------------------------------
// GET /api/items/:id
// ---------------------------------------------------------------------------

export const fieldChangeSchema = z.object({
  /** "State", "Assignee". */
  label: z.string(),
  /** Missing on long text, where showing both values wouldn't help. */
  from: z.string().optional(),
  to: z.string().optional(),
});
export type FieldChange = z.infer<typeof fieldChangeSchema>;

/** A draft as an item's details and the activity page show it. */
const draftRowSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  author: z.string(),
  reason: z.string(),
  state: z.string(),
  summary: z.string(),
  /** Why applying it failed, in the tool's words where it gave any. */
  error: z.string().optional(),
  /** What it changes, in an item's details, so each field can show what's drafted. */
  op: draftOpSchema.optional(),
  baseRevision: z.string().optional(),
});
export type DraftRow = z.infer<typeof draftRowSchema>;

/** A change made from this app, as an item's details and the activity page show it. */
const changeRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  draftId: z.string(),
  summary: z.string(),
  /** Whether a revert draft can be made, and if not, why. */
  revertible: z.boolean(),
  revertNote: z.string().optional(),
  /**
   * The item's revision this change produced, when it produced a new one. The re-sync
   * after an apply stores that revision in the history, so the two can be shown as one.
   */
  revision: z.string().optional(),
});
export type ChangeRow = z.infer<typeof changeRowSchema>;

export const itemDetailSchema = z.object({
  /** A draft item (a create draft's tempId) carries its draft mark, as in views. */
  item: viewItemSchema,
  /** Every link touching the item. */
  relations: z.array(relationSchema),
  /** The items at the other end: parent, children, links and possible duplicates, without descriptions. */
  linked: z.array(workItemSchema),
  /** Newest first. */
  history: z.array(
    z.object({
      revision: z.string(),
      at: z.string(),
      changes: z.array(fieldChangeSchema),
      /** Which job stored this version. Missing on versions stored before the app kept that. */
      job: versionJobSchema.optional(),
      /** Who made the change in the tool, when it says: Azure DevOps does, Jira's search doesn't. */
      by: changedBySchema.optional(),
    }),
  ),
  /** Drafts about this item, newest first. */
  drafts: z.array(draftRowSchema),
  /** The item as the drafts that wait would leave it, with names for what they set. Only when some wait. */
  drafted: viewItemSchema.optional(),
  /** Changes made from this app that touched the item, newest first. */
  changes: z.array(changeRowSchema),
  candidates: z.array(candidateRefSchema),
  /** The item's discussion, oldest first. Empty for a draft item, or before the sync read any. */
  comments: z.array(itemCommentSchema).default([]),
  /** The files attached to it in the tool, oldest first. Empty for a draft item, whose files are in its create draft. */
  attachments: z.array(itemAttachmentSchema).default([]),
});
export type ItemDetail = z.infer<typeof itemDetailSchema>;

// ---------------------------------------------------------------------------
// GET /api/activity
// ---------------------------------------------------------------------------

/** The item an activity entry is about, enough to name it and link to it. */
export const activityItemSchema = z.object({
  id: z.string(),
  system: sourceSchema,
  /** "SHOP-14" or "#1207". */
  displayId: z.string(),
  title: z.string(),
});
export type ActivityItem = z.infer<typeof activityItemSchema>;

/**
 * One thing that happened. An item's details leave `item` out, since every entry there is
 * about the same item; the activity page fills it in when the item is still here.
 */
const activityEntrySchema = z.discriminatedUnion("kind", [
  /**
   * A change made from this app, with the draft that says who drafted it and why, and the
   * fields its version changed. Either half can be missing: a create's draft names no
   * item yet, and a draft can be applied without a change this app could record.
   */
  z.object({
    kind: z.literal("applied"),
    key: z.string(),
    at: z.string(),
    item: activityItemSchema.optional(),
    change: changeRowSchema.optional(),
    draft: draftRowSchema.optional(),
    fields: z.array(fieldChangeSchema),
  }),
  /** A version from the tool that this app didn't make. */
  z.object({
    kind: z.literal("synced"),
    key: z.string(),
    at: z.string(),
    item: activityItemSchema.optional(),
    /** The first version the sync stored of this item. */
    first: z.boolean(),
    fields: z.array(fieldChangeSchema),
    /** Which job stored it. Missing on versions stored before the app kept that. */
    job: versionJobSchema.optional(),
    /** Who changed it in the tool, when the tool says. */
    by: changedBySchema.optional(),
  }),
  /** A draft that went nowhere: discarded, out of date or rewound. */
  z.object({
    kind: z.literal("dropped"),
    key: z.string(),
    at: z.string(),
    item: activityItemSchema.optional(),
    draft: draftRowSchema,
  }),
]);
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

export const activityPageSchema = z.object({
  /** Drafts that wait for me, newest first. Only on the first page. */
  waiting: z.array(draftRowSchema.extend({ item: activityItemSchema.optional() })),
  /** Newest first. */
  entries: z.array(activityEntrySchema),
  /** Pass as `before` to get the next, older page. Missing on the last page. */
  next: z.string().optional(),
});
export type ActivityPage = z.infer<typeof activityPageSchema>;

/** Entries per page of GET /api/activity, and the most it allows. */
export const ACTIVITY_PAGE = { default: 50, max: 200 } as const;
