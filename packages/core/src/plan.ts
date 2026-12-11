/**
 * The Planning view's critical path (PLAN.md M20): the chain of blocking links that decides an
 * end date. Items keep the dates their tools give them, so nothing is scheduled here; this says
 * how much room each item has before it pushes the end, and which have none.
 *
 * Pure: the items, their days and the links are arguments. The api runs it over every matching
 * planned item (POST /api/plan/critical-path), not over the rows the browser happens to hold.
 */
import { z } from "zod";
import { roomBetween, type DayCount } from "./dates";
import { daySchema, querySchema } from "./schemas";

/** Items with blocking links the api reads at most; beyond that it says so. */
export const PLAN_LINKED_LIMIT = 20_000;

/** How room between two items is counted: every day, or Monday to Friday. */
export const dayCountSchema = z.enum(["calendar", "working"]);

/** An item as the critical path needs it: its place in time. */
export interface PlannedItem {
  id: string;
  start: string;
  end: string;
}

/** "from blocks to": `from` has to finish before `to` starts. */
export interface BlockingLink {
  from: string;
  to: string;
}

export interface CriticalPath {
  /** The item whose end the path decides: the one asked for, else the one that ends last. Null without items. */
  end: string | null;
  /** The items without room, from the first to start to the end item. Empty when nothing blocks the end item. */
  path: { id: string; room: number }[];
  /** The links between them, with the days between the blocker's end and the blocked item's start. */
  links: { from: string; to: string; room: number }[];
  /** Every item on a chain to the end item, with the days it can slip before the end does. */
  rooms: Record<string, number>;
  /** Links left out because they go round in a circle: each circle's items. */
  circles: string[][];
}

const linkKey = (link: BlockingLink) => `${link.from}\u0000${link.to}`;

/** Groups of items that block each other in a circle (Tarjan's strongly connected components), without recursion. */
function circlesOf(ids: readonly string[], next: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const circles: string[][] = [];
  let counter = 0;
  for (const root of ids) {
    if (index.has(root)) continue;
    const work: { id: string; edge: number }[] = [{ id: root, edge: 0 }];
    while (work.length > 0) {
      const frame = work.at(-1)!;
      const { id } = frame;
      if (frame.edge === 0) {
        index.set(id, counter);
        low.set(id, counter);
        counter += 1;
        stack.push(id);
        onStack.add(id);
      }
      const targets = next.get(id) ?? [];
      if (frame.edge < targets.length) {
        const target = targets[frame.edge]!;
        frame.edge += 1;
        if (!index.has(target)) work.push({ id: target, edge: 0 });
        else if (onStack.has(target)) low.set(id, Math.min(low.get(id)!, index.get(target)!));
        continue;
      }
      work.pop();
      const parent = work.at(-1);
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(id)!));
      if (low.get(id) !== index.get(id)) continue;
      const group: string[] = [];
      for (;;) {
        const member = stack.pop()!;
        onStack.delete(member);
        group.push(member);
        if (member === id) break;
      }
      if (group.length > 1 || targets.includes(id)) circles.push(group.sort());
    }
  }
  return circles;
}

/**
 * Which items decide when `end` finishes. Each link has room: the days between its blocker's end
 * and the start of what it blocks. Each item has room: 0 for the end item, else the least of
 * (its link's room + the room of what it blocks) over the links that lead to the end item. An
 * item is critical when that's 0 or less: any delay moves the end, or it's already too late.
 * Links to or from items that aren't given, and links in a circle, don't count.
 */
export function criticalPath(items: readonly PlannedItem[], links: readonly BlockingLink[], options: { end?: string | undefined; days: DayCount }): CriticalPath {
  const byId = new Map(items.map((item) => [item.id, item]));
  const empty: CriticalPath = { end: null, path: [], links: [], rooms: {}, circles: [] };
  if (byId.size === 0) return empty;

  const seen = new Set<string>();
  let edges = links.filter((link) => {
    if (!byId.has(link.from) || !byId.has(link.to) || seen.has(linkKey(link))) return false;
    seen.add(linkKey(link));
    return true;
  });
  const outOf = (list: readonly BlockingLink[]) => {
    const next = new Map<string, string[]>();
    for (const link of list) next.set(link.from, [...(next.get(link.from) ?? []), link.to]);
    return next;
  };
  const ids = [...byId.keys()].sort();
  const circles = circlesOf(ids, outOf(edges));
  if (circles.length > 0) {
    const circleOf = new Map(circles.flatMap((group, index) => group.map((id) => [id, index] as const)));
    edges = edges.filter((link) => circleOf.get(link.from) === undefined || circleOf.get(link.from) !== circleOf.get(link.to));
  }

  // The end item: the one asked for when it's planned, else the last to end (the first by id on a tie).
  const end = options.end !== undefined && byId.has(options.end) ? options.end : ids.reduce((last, id) => (byId.get(id)!.end > byId.get(last)!.end ? id : last));

  // Rooms from the end item backwards, over the links that lead to it. A blocker's room is final
  // once everything it blocks on the way to the end has its own: count those down, then take it.
  const into = new Map<string, BlockingLink[]>();
  for (const link of edges) into.set(link.to, [...(into.get(link.to) ?? []), link]);
  const reaches = new Set<string>([end]);
  const queue = [end];
  while (queue.length > 0) {
    for (const link of into.get(queue.pop()!) ?? []) {
      if (reaches.has(link.from)) continue;
      reaches.add(link.from);
      queue.push(link.from);
    }
  }
  const toEnd = edges.filter((link) => reaches.has(link.from) && reaches.has(link.to));
  const roomOfLink = (link: BlockingLink) => roomBetween(byId.get(link.from)!.end, byId.get(link.to)!.start, options.days);
  const waiting = new Map<string, number>();
  for (const link of toEnd) waiting.set(link.from, (waiting.get(link.from) ?? 0) + 1);
  const room = new Map<string, number>([[end, 0]]);
  const ready = [end];
  while (ready.length > 0) {
    const id = ready.pop()!;
    for (const link of into.get(id) ?? []) {
      if (!reaches.has(link.from)) continue;
      const through = roomOfLink(link) + room.get(id)!;
      room.set(link.from, Math.min(room.get(link.from) ?? Infinity, through));
      const left = waiting.get(link.from)! - 1;
      waiting.set(link.from, left);
      if (left === 0) ready.push(link.from);
    }
  }

  const critical = toEnd.filter((link) => roomOfLink(link) + room.get(link.to)! <= 0 && room.get(link.to)! <= 0);
  // Critical links form chains to the end item; an item is on the path when such a chain holds it.
  const onPath = new Set<string>();
  if (critical.length > 0) {
    const criticalInto = new Map<string, BlockingLink[]>();
    for (const link of critical) criticalInto.set(link.to, [...(criticalInto.get(link.to) ?? []), link]);
    const walk = [end];
    onPath.add(end);
    while (walk.length > 0) {
      for (const link of criticalInto.get(walk.pop()!) ?? []) {
        if (onPath.has(link.from)) continue;
        onPath.add(link.from);
        walk.push(link.from);
      }
    }
  }
  const byStart = (a: string, b: string) => byId.get(a)!.start.localeCompare(byId.get(b)!.start) || byId.get(a)!.end.localeCompare(byId.get(b)!.end) || a.localeCompare(b);
  const pathLinks = critical.filter((link) => onPath.has(link.from) && onPath.has(link.to));
  // Blockers before what they block, whatever their dates say; among items free to go, the first to start.
  const blockers = new Map<string, number>();
  const blocks = new Map<string, string[]>();
  for (const link of pathLinks) {
    blockers.set(link.to, (blockers.get(link.to) ?? 0) + 1);
    blocks.set(link.from, [...(blocks.get(link.from) ?? []), link.to]);
  }
  const free = [...onPath].filter((id) => !blockers.has(id)).sort(byStart);
  const ordered: string[] = [];
  while (free.length > 0) {
    const id = free.shift()!;
    ordered.push(id);
    const released = (blocks.get(id) ?? []).filter((next) => {
      const left = blockers.get(next)! - 1;
      blockers.set(next, left);
      return left === 0;
    });
    if (released.length > 0) {
      free.push(...released);
      free.sort(byStart);
    }
  }
  return {
    end,
    path: ordered.map((id) => ({ id, room: room.get(id)! })),
    links: pathLinks.map((link) => ({ from: link.from, to: link.to, room: roomOfLink(link) })),
    rooms: Object.fromEntries([...room].sort(([a], [b]) => a.localeCompare(b))),
    circles,
  };
}

// ---------------------------------------------------------------------------
// POST /api/plan/critical-path
// ---------------------------------------------------------------------------

export const criticalPathRequestSchema = z.strictObject({
  /** The view's filters. Only planned items count, whatever `planned` says. */
  query: querySchema.default({}),
  /** The item whose end the path should decide: the selected one. Left out, or not planned: the last to end. */
  end: z.string().min(1).optional(),
  days: dayCountSchema.default("calendar"),
});
export type CriticalPathRequest = z.input<typeof criticalPathRequestSchema>;

export const criticalPathSchema = z.object({
  end: z.string().nullable(),
  /** The end item's title, to say whose end the path decides. */
  endTitle: z.string().nullable(),
  days: dayCountSchema,
  path: z.array(z.object({ id: z.string(), title: z.string(), start: daySchema, end: daySchema, room: z.number().int() })),
  links: z.array(z.object({ from: z.string(), to: z.string(), room: z.number().int() })),
  rooms: z.record(z.string(), z.number().int()),
  circles: z.array(z.array(z.string())),
  /** Planned items in view that a blocking link joins to another one. 0: there's no path to show. */
  linked: z.number().int(),
  /** More than PLAN_LINKED_LIMIT of them: the path is over the first that many. */
  limited: z.boolean(),
});
export type CriticalPathResult = z.infer<typeof criticalPathSchema>;
