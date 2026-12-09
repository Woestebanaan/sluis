/**
 * The Planning view's time axis (PLAN.md M20): which day sits at which pixel at each zoom, and
 * the two rows of its header. Days are whole numbers (dayNumber in packages/core), so nothing
 * here knows a time zone. Pure: today is an argument.
 */
import { dayNumber, dayOfNumber, dayText, weekdayOfNumber, type PlanZoom } from "@planner/core";

/** Pixels a day takes: days readable at "week", weeks at "month", months at "quarter". */
const DAY_WIDTH: Record<PlanZoom, number> = { week: 36, month: 12, quarter: 4 };

/** How far the axis reaches before and after today. Dates beyond it stop at its edge. */
const REACH_DAYS = 5 * 366;

export interface TimeScale {
  zoom: PlanZoom;
  dayWidth: number;
  /** The day at x = 0: a Monday. */
  first: number;
  /** The last day on the axis. */
  last: number;
  width: number;
}

export function timeScale(zoom: PlanZoom, today: number): TimeScale {
  const start = today - REACH_DAYS;
  const first = start - weekdayOfNumber(start);
  const last = today + REACH_DAYS;
  return { zoom, dayWidth: DAY_WIDTH[zoom], first, last, width: (last - first + 1) * DAY_WIDTH[zoom] };
}

/** Where a day starts on the axis. Days off the axis stop at its edges. */
export const xOfDay = (scale: TimeScale, day: number): number => (Math.min(Math.max(day, scale.first), scale.last + 1) - scale.first) * scale.dayWidth;

/** The day under a pixel. */
export const dayAtX = (scale: TimeScale, x: number): number => Math.min(Math.max(scale.first + Math.floor(x / scale.dayWidth), scale.first), scale.last);

export interface Tick {
  key: string;
  x: number;
  width: number;
  label: string;
  /** Longer words for a tooltip and for screen readers. */
  title: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const partsOf = (day: number) => {
  const [year = 1970, month = 1, date = 1] = dayOfNumber(day).split("-").map(Number);
  return { year, month, date };
};
const firstOfMonth = (year: number, month: number): number => dayNumber(`${year}-${String(month).padStart(2, "0")}-01`);

/** The ISO week a day is in: the week with its year's first Thursday is week 1. */
export function isoWeek(day: number): number {
  const thursday = day - weekdayOfNumber(day) + 3;
  const { year } = partsOf(thursday);
  return Math.floor((thursday - firstOfMonth(year, 1)) / 7) + 1;
}

/** Month by month from the one `from` is in to the one `to` is in. */
function months(from: number, to: number): { year: number; month: number; start: number; end: number }[] {
  const result = [];
  let { year, month } = partsOf(from);
  for (;;) {
    const start = firstOfMonth(year, month);
    if (start > to) break;
    const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
    result.push({ year, month, start, end: firstOfMonth(next.year, next.month) - 1 });
    ({ year, month } = next);
  }
  return result;
}

const tick = (scale: TimeScale, key: string, start: number, end: number, label: string, title: string): Tick => ({
  key,
  x: xOfDay(scale, start),
  width: xOfDay(scale, end + 1) - xOfDay(scale, start),
  label,
  title,
});

/**
 * The header's two rows for the pixels on screen: months over days at "week", months over weeks
 * at "month", quarters over months at "quarter".
 */
export function headerTicks(scale: TimeScale, fromX: number, toX: number): { top: Tick[]; bottom: Tick[] } {
  const from = dayAtX(scale, fromX);
  const to = dayAtX(scale, toX);
  const inMonths = months(from, to);
  const monthTick = (m: (typeof inMonths)[number], short: boolean) =>
    tick(scale, `m${m.year}-${m.month}`, m.start, m.end, short ? MONTHS[m.month - 1]!.slice(0, 3) : `${MONTHS[m.month - 1]} ${m.year}`, `${MONTHS[m.month - 1]} ${m.year}`);

  if (scale.zoom === "quarter") {
    const quarters = new Map<string, Tick>();
    for (const m of inMonths) {
      const quarter = Math.floor((m.month - 1) / 3) + 1;
      const key = `q${m.year}-${quarter}`;
      if (quarters.has(key)) continue;
      const start = firstOfMonth(m.year, quarter * 3 - 2);
      const end = (quarter === 4 ? firstOfMonth(m.year + 1, 1) : firstOfMonth(m.year, quarter * 3 + 1)) - 1;
      quarters.set(key, tick(scale, key, start, end, `Q${quarter} ${m.year}`, `Quarter ${quarter} of ${m.year}`));
    }
    return { top: [...quarters.values()], bottom: inMonths.map((m) => monthTick(m, true)) };
  }

  const top = inMonths.map((m) => monthTick(m, false));
  if (scale.zoom === "month") {
    const bottom: Tick[] = [];
    for (let monday = from - weekdayOfNumber(from); monday <= to; monday += 7) {
      const week = isoWeek(monday);
      const { date, month } = partsOf(monday);
      bottom.push(tick(scale, `w${monday}`, monday, monday + 6, `${date} ${MONTHS[month - 1]!.slice(0, 3)}`, `Week ${week}, from ${date} ${MONTHS[month - 1]}`));
    }
    return { top, bottom };
  }
  const bottom: Tick[] = [];
  for (let day = from; day <= to; day++) {
    const { date, month, year } = partsOf(day);
    const weekday = WEEKDAYS[weekdayOfNumber(day)]!;
    bottom.push(tick(scale, `d${day}`, day, day, `${weekday.slice(0, 1)} ${date}`, `${weekday} ${date} ${MONTHS[month - 1]} ${year}`));
  }
  return { top, bottom };
}

/** "2 Feb 2026", or without the year when it's `thisYear`: a bar's words, the same as a draft's. */
export const dayWords = dayText;
