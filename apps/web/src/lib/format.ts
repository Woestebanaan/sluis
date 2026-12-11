/** Small display helpers. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "12 min ago", "3 hours ago", "5 days ago". */
export function timeAgo(iso: string, now: number): string {
  const elapsed = now - Date.parse(iso);
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  const days = Math.floor(elapsed / DAY);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** "18:20", in the browser's own format. */
export function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { timeStyle: "short" });
}

/** The local calendar day, for grouping: "2026-11-08". */
export function dayKey(iso: string | number): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** "Today", "Yesterday", "Friday 6 November", and the year too when it isn't this year's. */
export function dayLabel(iso: string, now: number): string {
  const date = new Date(iso);
  const today = new Date(now);
  if (dayKey(iso) === dayKey(now)) return "Today";
  if (dayKey(iso) === dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime())) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** A planning date ("2026-11-19") as a day here: it has no time zone, so it's never shifted into one. */
export function dayDate(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** A day such as 2026-12-21 in few words, for a table's column: the year only when it isn't this one. */
export function shortDay(day: string, now: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

/** A planning day as a Date at midnight here, which is what a calendar shows. Nothing when it isn't a day. */
export function dateOfDay(day: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const local = new Date(year, month - 1, date);
  // 31 February isn't a day: the Date moves on to March.
  return local.getMonth() === month - 1 && local.getDate() === date ? local : undefined;
}

/** The day a calendar's Date is on, here: the way back from `dateOfDay`. */
export const dayOfDate = (date: Date): string => dayKey(date.getTime());

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * A URL that's safe to put in a link. Links come from the tools, and a person can
 * type anything there, including a javascript: address.
 */
export function safeUrl(url: string): string | undefined {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/** 1.2 MB, 340 KB, 12 bytes. */
export function fileSize(bytes: number | undefined): string | undefined {
  if (bytes === undefined) return undefined;
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** "SHOP-14" for jira:SHOP-14 and "#1207" for ado:1207: an item's id the way its tool writes it, when only the id is at hand. */
export const shortId = (id: string): string => id.replace(/^jira:/, "").replace(/^ado:/, "#");

/** What an error says, or `fallback` for something thrown that isn't an Error. */
export const errorMessage = (error: unknown, fallback = "Something went wrong. Try again."): string => (error instanceof Error ? error.message : fallback);
