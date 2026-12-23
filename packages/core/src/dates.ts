/**
 * Planning dates: an item's start and end as calendar days ("2026-11-19"), never moments
 * (PLAN.md M20, docs/notes/dates.md). Jira keeps days; Azure DevOps keeps a moment, midnight
 * where the person who picked the day is, so reading one needs the time zone. Pure: the time
 * zone and every date are arguments.
 */
import type { Source, SprintRef } from "./schemas";

/** What the tool calls an item's start. */
export const START_DATE_LABEL = "Start date";

/** What the tool calls an item's end: Azure DevOps' Target Date, Jira's Due date. A GitHub Project names its date fields itself, so there it's sluis's own word. */
export const END_DATE_LABELS: Record<Source, string> = { "azure-devops": "Target date", jira: "Due date", github: "End date" };

/**
 * The calendar day a moment falls on in a time zone: "2026-11-18T23:00:00Z" is 19 November in
 * Amsterdam. Undefined for text that isn't a moment. Throws for a time zone that doesn't exist,
 * which is a setting to fix.
 */
export function dayInTimeZone(moment: string, timeZone: string): string | undefined {
  const time = Date.parse(moment);
  if (Number.isNaN(time)) return undefined;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(time);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Whether a time zone name is one this runtime knows, such as "Europe/Amsterdam". */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Whether text is a real calendar day written as "2026-11-19". */
export function isDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === text;
}

// ---------------------------------------------------------------------------
// Days as numbers, for the Planning view's axis and the room between items
// ---------------------------------------------------------------------------

export const DAY_MS = 86_400_000;

/**
 * Whole days from today, by the calendar in UTC, until a day such as 2027-03-01: 0 on the day
 * itself, less after it. To a moment, part of a day counts as a whole one. Nothing for text that
 * is neither.
 */
export function daysUntil(day: string, now: Date): number | undefined {
  const then = Date.parse(day.length === 10 ? `${day}T00:00:00.000Z` : day);
  return Number.isNaN(then) ? undefined : Math.ceil((then - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY_MS);
}

/** A day as a whole number, one apart for days that follow each other. */
export function dayNumber(day: string): number {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, date) / DAY_MS);
}

/** The day a number stands for: dayNumber's inverse. */
export const dayOfNumber = (number: number): string => new Date(number * DAY_MS).toISOString().slice(0, 10);

export const addDays = (day: string, days: number): string => dayOfNumber(dayNumber(day) + days);

/** 0 for Monday up to 6 for Sunday. Day 0 (1 January 1970) was a Thursday. */
export const weekdayOfNumber = (number: number): number => (((number + 3) % 7) + 7) % 7;

const isWeekendNumber = (number: number): boolean => weekdayOfNumber(number) >= 5;

/** Working days (Monday to Friday) up to and including a day, counted from a fixed Monday long ago. */
function workingDaysThrough(number: number): number {
  const shifted = number + 3;
  const weeks = Math.floor(shifted / 7);
  return weeks * 5 + Math.min(shifted - weeks * 7 + 1, 5);
}

/** How the room between two items is counted (PLAN.md M20; a setting on the Settings page). */
export type DayCount = "calendar" | "working";

/**
 * The days between one item's end and the start of the item it blocks: 0 when the second
 * starts the day after the first ends, negative when it starts before that. In working days,
 * an end on a weekend counts as the Friday before and a start as the Monday after.
 */
export function roomBetween(end: string, start: string, days: DayCount): number {
  let from = dayNumber(end);
  let to = dayNumber(start);
  if (days === "calendar") return to - from - 1;
  while (isWeekendNumber(from)) from -= 1;
  while (isWeekendNumber(to)) to += 1;
  return workingDaysThrough(to - 1) - workingDaysThrough(from);
}

/** When an item is planned, and where that comes from. */
export interface PlanSpan {
  start?: string;
  end?: string;
  /** "own": the item's dates. "sprint": it has none, and its sprint has both. */
  from: "own" | "sprint";
}

type Plannable = { startDate?: string | undefined; endDate?: string | undefined; sprint?: SprintRef | undefined };

/**
 * An item's place in time: its own dates when it has either, else its sprint's when that has
 * both. Undefined for an item that isn't planned.
 */
export function planSpan(item: Plannable): PlanSpan | undefined {
  if (item.startDate !== undefined || item.endDate !== undefined) {
    // A start after the end is someone's mistake in the tool; the bar still needs a left and a right.
    const swapped = item.startDate !== undefined && item.endDate !== undefined && item.startDate > item.endDate;
    const start = swapped ? item.endDate : item.startDate;
    const end = swapped ? item.startDate : item.endDate;
    return { ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}), from: "own" };
  }
  if (item.sprint?.start !== undefined && item.sprint.end !== undefined) return { start: item.sprint.start, end: item.sprint.end, from: "sprint" };
  return undefined;
}

export const isPlanned = (item: Plannable): boolean => planSpan(item) !== undefined;

/** Whether a day compares with another the way `how` says: days as "2026-11-19" sort as text. */
export function dayCompares(day: string, how: "<" | "<=" | "=" | ">=" | ">", other: string): boolean {
  if (how === "<") return day < other;
  if (how === "<=") return day <= other;
  if (how === "=") return day === other;
  return how === ">=" ? day >= other : day > other;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A day in words, "2 Feb 2026": the same wherever it's read, for a draft's words and a bar's. Without the year when it's `thisYear`. */
export function dayText(day: string, thisYear?: number): string {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return `${date} ${MONTH_NAMES[month - 1] ?? month}${year === thisYear ? "" : ` ${year}`}`;
}

/**
 * The moment Azure DevOps keeps for a picked day: that day's midnight in the time zone, in UTC
 * ("2026-11-19" in Amsterdam is "2026-11-18T23:00:00.000Z"), as its own form stores it and
 * dayInTimeZone reads it back. Found by trying the offsets a time zone can have.
 */
export function midnightInTimeZone(day: string, timeZone: string): string {
  const utcMidnight = dayNumber(day) * DAY_MS;
  // Offsets run from UTC-12 to UTC+14, in quarter hours.
  for (let minutes = -14 * 60; minutes <= 12 * 60; minutes += 15) {
    const moment = new Date(utcMidnight + minutes * 60_000);
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(moment);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    if (`${part("year")}-${part("month")}-${part("day")}` === day && part("hour") === "00" && part("minute") === "00") return moment.toISOString();
  }
  // A day whose midnight a clock change skips: its first moment is close enough, and reads back as that day.
  return new Date(utcMidnight).toISOString();
}

/** A token or a secret that runs out within this many days is said so: on the page, in a notification and to the agent. */
export const RUNS_OUT_SOON_DAYS = 14;
