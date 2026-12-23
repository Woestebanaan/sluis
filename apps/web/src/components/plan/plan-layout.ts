/**
 * Where the Planning view draws things (PLAN.md M20): each row's bar from its item's dates, a
 * parent's bracket over what's planned below it, and the arrows for blocking links. Pure
 * geometry in the chart's own pixels (x from the axis' first day, y from the first row), so it
 * can be tested without a page.
 */
import { addDays, dayNumber, sprintGroup, type Meta, type PlanSpan, type Source } from "@planner/core";
import { xOfDay, type TimeScale } from "./time-scale";

export const ROW_HEIGHT = 34;
export const BAR_HEIGHT = 16;
/** A bar is never thinner than this, so a one-day item at "quarter" can still be seen and clicked. */
const MIN_BAR = 6;
/** How far a bar with only a start reaches before it has faded out. */
const OPEN_DAYS = 14;
const OPEN_MIN = 72;

export interface Bar {
  /**
   * "bar": a start and an end. "milestone": only an end, a diamond on that day. "open": only a
   * start, fading to the right. "sprint": no dates of its own, drawn over its sprint.
   */
  kind: "bar" | "milestone" | "open" | "sprint";
  x: number;
  width: number;
  /** Where arrows leave (the end) and arrive (the start). */
  left: number;
  right: number;
}

export function barOf(scale: TimeScale, span: PlanSpan): Bar {
  if (span.start !== undefined && span.end !== undefined) {
    const x = xOfDay(scale, dayNumber(span.start));
    const width = Math.max(xOfDay(scale, dayNumber(span.end) + 1) - x, MIN_BAR);
    return { kind: span.from === "sprint" ? "sprint" : "bar", x, width, left: x, right: x + width };
  }
  if (span.end !== undefined) {
    // The diamond's point is the end of its day.
    const x = xOfDay(scale, dayNumber(span.end) + 1);
    return { kind: "milestone", x: x - BAR_HEIGHT / 2, width: BAR_HEIGHT, left: x - BAR_HEIGHT / 2, right: x + BAR_HEIGHT / 2 };
  }
  const x = xOfDay(scale, dayNumber(span.start!));
  const width = Math.max(OPEN_DAYS * scale.dayWidth, OPEN_MIN);
  return { kind: "open", x, width, left: x, right: x + width };
}

/** A parent's bracket: from the earliest start below it to the latest end. */
export function bracketOf(scale: TimeScale, below: { start: string; end: string }): { x: number; width: number } {
  const x = xOfDay(scale, dayNumber(below.start));
  return { x, width: Math.max(xOfDay(scale, dayNumber(below.end) + 1) - x, MIN_BAR) };
}

const rowMiddle = (index: number): number => index * ROW_HEIGHT + ROW_HEIGHT / 2;

/** How far an arrow runs straight out of a bar before it turns. */
const STUB = 10;

/**
 * An arrow from the end of the bar that blocks to the start of the one it blocks, in right
 * angles. When the blocked bar starts too far left to reach going right, the arrow goes round:
 * out, between the two rows, back, and in from the left.
 */
export function arrowPath(from: { x: number; row: number }, to: { x: number; row: number }): string {
  const y1 = rowMiddle(from.row);
  const y2 = rowMiddle(to.row);
  const out = from.x + STUB;
  if (to.x - STUB >= out) return `M ${from.x} ${y1} H ${out} V ${y2} H ${to.x}`;
  // Same row can't happen for two items; a row apart or more, the turn runs along the edge between rows.
  const between = y1 + (y2 >= y1 ? ROW_HEIGHT / 2 : -ROW_HEIGHT / 2);
  return `M ${from.x} ${y1} H ${out} V ${between} H ${to.x - STUB} V ${y2} H ${to.x}`;
}

/** Strips of sprints under the axis at most: one per project in view. */
const MAX_SPRINT_STRIPS = 3;

interface SprintBand {
  id: string;
  name: string;
  start: number;
  end: number;
  running: boolean;
}

export interface SprintStrip {
  /** "Jira", or an Azure DevOps project. */
  label: string;
  bands: SprintBand[];
}

/** Whether a tool's sprints hold other sprints: Azure DevOps' iterations do, as "Release 1" holds "Release 1\Sprint 3". */
const SPRINTS_NEST: Record<Source, boolean> = { jira: false, "azure-devops": true, github: false };

/**
 * The sprints to draw, a strip per project in view: only sprints with both dates, and of Azure
 * DevOps' iterations only the leaves ("Release 1\Sprint 3", not "Release 1"). A sprint's days are
 * its UTC days (packages/db/src/query.ts, sprintDay).
 */
export function sprintStrips(sprints: Meta["sprints"], inView: ReadonlySet<string>, today: number): SprintStrip[] {
  const ids = sprints.map((sprint) => sprint.id);
  const strips = new Map<string, SprintStrip>();
  for (const sprint of sprints) {
    if (!sprint.start || !sprint.end) continue;
    if (SPRINTS_NEST[sprint.source] && ids.some((other) => other.startsWith(`${sprint.id}\\`))) continue;
    const { key, label } = sprintGroup(sprint);
    if (!inView.has(key)) continue;
    const start = dayNumber(sprint.start.slice(0, 10));
    const end = dayNumber(sprint.end.slice(0, 10));
    if (end < start) continue;
    const strip = strips.get(key) ?? { label, bands: [] };
    strip.bands.push({ id: sprint.id, name: sprint.name, start, end, running: start <= today && today <= end });
    strips.set(key, strip);
  }
  return [...strips.values()].map((strip) => ({ ...strip, bands: strip.bands.sort((a, b) => a.start - b.start) })).slice(0, MAX_SPRINT_STRIPS);
}

/** What a drag on a bar changes: the whole bar, or one of its ends. */
export type DragMode = "move" | "start" | "end";

/**
 * An item's dates after its bar was dragged `days` days: both for a move, one for an end. An end
 * never passes the other one, so the bar is a day long at least. A bar with one date has only
 * that one to move.
 */
export function draggedDates(span: PlanSpan, mode: DragMode, days: number): { startDate?: string; endDate?: string } {
  const { start, end } = span;
  if (mode === "move" || start === undefined || end === undefined) {
    return { ...(start !== undefined ? { startDate: addDays(start, days) } : {}), ...(end !== undefined ? { endDate: addDays(end, days) } : {}) };
  }
  if (mode === "start") {
    const moved = addDays(start, days);
    return { startDate: moved > end ? end : moved, endDate: end };
  }
  const moved = addDays(end, days);
  return { startDate: start, endDate: moved < start ? start : moved };
}
