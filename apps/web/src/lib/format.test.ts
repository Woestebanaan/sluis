import { describe, expect, it } from "vitest";
import { dateOfDay, dayKey, dayLabel, dayOfDate, safeUrl, shortDay, timeAgo } from "./format";

describe("timeAgo", () => {
  const now = Date.parse("2026-11-06T12:00:00.000Z");
  const ago = (ms: number) => timeAgo(new Date(now - ms).toISOString(), now);

  it("reads naturally at each scale", () => {
    expect(ago(30_000)).toBe("just now");
    expect(ago(12 * 60_000)).toBe("12 min ago");
    expect(ago(60 * 60_000)).toBe("1 hour ago");
    expect(ago(3 * 60 * 60_000)).toBe("3 hours ago");
    expect(ago(24 * 60 * 60_000)).toBe("1 day ago");
    expect(ago(5 * 24 * 60 * 60_000)).toBe("5 days ago");
  });

  it("treats a clock slightly ahead as now", () => {
    expect(ago(-5_000)).toBe("just now");
  });
});

describe("safeUrl", () => {
  it("lets web addresses through", () => {
    expect(safeUrl("https://example.atlassian.net/browse/SHOP-1")).toBe("https://example.atlassian.net/browse/SHOP-1");
    expect(safeUrl("http://intranet/page")).toBe("http://intranet/page");
  });

  it("refuses anything that could run or isn't a link", () => {
    for (const url of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "not a url", ""]) {
      expect(safeUrl(url), url).toBeUndefined();
    }
  });
});

describe("dayLabel", () => {
  // Local times, so the test means the same in every time zone.
  const now = new Date(2026, 10, 8, 9, 30).getTime();
  const at = (...parts: [number, number, number, number?]) => new Date(parts[0], parts[1], parts[2], parts[3] ?? 12).toISOString();

  it("calls today and yesterday by name, from midnight to midnight", () => {
    expect(dayLabel(at(2026, 10, 8, 0), now)).toBe("Today");
    expect(dayLabel(at(2026, 10, 8, 23), now)).toBe("Today");
    expect(dayLabel(at(2026, 10, 7, 23), now)).toBe("Yesterday");
    expect(dayLabel(at(2026, 10, 7, 0), now)).toBe("Yesterday");
    expect(dayLabel(at(2026, 10, 6, 23), now)).not.toMatch(/Today|Yesterday/);
  });

  it("knows yesterday across the turn of a month and a year", () => {
    expect(dayLabel(at(2026, 9, 31), new Date(2026, 10, 1, 9).getTime())).toBe("Yesterday");
    expect(dayLabel(at(2025, 11, 31), new Date(2026, 0, 1, 9).getTime())).toBe("Yesterday");
  });

  it("adds the year only for another year", () => {
    expect(dayLabel(at(2026, 0, 2), now)).not.toContain("2026");
    expect(dayLabel(at(2025, 0, 2), now)).toContain("2025");
  });
});

describe("dayKey", () => {
  it("groups by the local calendar day", () => {
    expect(dayKey(new Date(2026, 10, 8, 0, 1).toISOString())).toBe("2026-11-08");
    expect(dayKey(new Date(2026, 10, 8, 23, 59).getTime())).toBe("2026-11-08");
  });
});

describe("shortDay", () => {
  it("leaves the year out of a day in this year, and says it for another", () => {
    const now = new Date(2026, 11, 11).getTime();
    const words = (day: string, year?: boolean) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8))).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
    expect(shortDay("2026-12-21", now)).toBe(words("2026-12-21"));
    expect(shortDay("2026-12-21", now)).not.toContain("2026");
    expect(shortDay("2027-03-12", now)).toBe(words("2027-03-12", true));
    expect(shortDay("2027-03-12", now)).toContain("2027");
  });
});

describe("dateOfDay and dayOfDate", () => {
  it("turn a planning day into a calendar's Date, at midnight here, and back", () => {
    const date = dateOfDay("2026-03-06")!;
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 2, 6, 0]);
    expect(dayOfDate(date)).toBe("2026-03-06");
    expect(dayOfDate(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });

  it("has no Date for what isn't a day", () => {
    for (const text of ["", "2026-3-6", "2026-02-31", "2026-13-01", "tomorrow"]) expect(dateOfDay(text)).toBeUndefined();
  });
});
