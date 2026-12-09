import { describe, expect, it } from "vitest";
import { dayInTimeZone, dayText, isDay, isTimeZone, midnightInTimeZone } from "./dates";

describe("dayInTimeZone", () => {
  it("reads midnight in Amsterdam, stored in UTC, as that day: winter and summer", () => {
    expect(dayInTimeZone("2026-11-18T23:00:00Z", "Europe/Amsterdam")).toBe("2026-11-19");
    expect(dayInTimeZone("2026-06-30T22:00:00Z", "Europe/Amsterdam")).toBe("2026-07-01");
  });

  it("keeps the day for a moment during it", () => {
    expect(dayInTimeZone("2026-11-19T08:00:00Z", "Europe/Amsterdam")).toBe("2026-11-19");
    expect(dayInTimeZone("2026-11-19T12:11:00.53Z", "Europe/Amsterdam")).toBe("2026-11-19");
    expect(dayInTimeZone("2026-11-19T00:00:00Z", "UTC")).toBe("2026-11-19");
  });

  it("follows the time zone it's given", () => {
    expect(dayInTimeZone("2026-11-19T03:00:00Z", "America/New_York")).toBe("2026-11-18");
  });

  it("has no day for text that isn't a moment", () => {
    expect(dayInTimeZone("soon", "Europe/Amsterdam")).toBeUndefined();
  });
});

describe("isTimeZone and isDay", () => {
  it("knows a time zone from a made-up one", () => {
    expect(isTimeZone("Europe/Amsterdam")).toBe(true);
    expect(isTimeZone("Europe/Sluis")).toBe(false);
  });

  it("takes real days only", () => {
    expect(isDay("2026-11-19")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-11-19T00:00:00Z")).toBe(false);
  });
});

describe("midnightInTimeZone", () => {
  it("is the moment Azure DevOps keeps for a day picked in Amsterdam, winter and summer", () => {
    expect(midnightInTimeZone("2026-11-19", "Europe/Amsterdam")).toBe("2026-11-18T23:00:00.000Z");
    expect(midnightInTimeZone("2026-07-01", "Europe/Amsterdam")).toBe("2026-06-30T22:00:00.000Z");
  });

  it("reads back as the same day, in any time zone, also around a clock change", () => {
    for (const zone of ["Europe/Amsterdam", "UTC", "America/New_York", "Asia/Kolkata", "Pacific/Auckland", "America/Sao_Paulo"]) {
      for (const day of ["2026-01-01", "2026-03-29", "2026-03-30", "2026-10-25", "2026-10-26", "2026-12-31"]) {
        expect(dayInTimeZone(midnightInTimeZone(day, zone), zone)).toBe(day);
      }
    }
  });
});

describe("dayText", () => {
  it("writes a day in words, with the year unless it's this one", () => {
    expect(dayText("2026-02-02")).toBe("2 Feb 2026");
    expect(dayText("2026-02-02", 2026)).toBe("2 Feb");
  });
});
