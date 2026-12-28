import { dayNumber, sprintGroupKeyOf } from "@planner/core";
import { describe, expect, it } from "vitest";
import { arrowPath, barOf, bracketOf, draggedDates, ROW_HEIGHT, sprintStrips } from "./plan-layout";
import { dayAtX, dayWords, headerTicks, isoWeek, timeScale, xOfDay } from "./time-scale";

const TODAY = dayNumber("2026-02-10");

describe("the time axis", () => {
  it("starts on a Monday and puts each day a day's width further, at every zoom", () => {
    for (const [zoom, width] of [["week", 36], ["month", 12], ["quarter", 4]] as const) {
      const scale = timeScale(zoom, TODAY);
      expect(xOfDay(scale, scale.first)).toBe(0);
      expect((scale.first + 3) % 7).toBe(0);
      expect(xOfDay(scale, TODAY + 1) - xOfDay(scale, TODAY)).toBe(width);
      expect(dayAtX(scale, xOfDay(scale, TODAY) + width - 1)).toBe(TODAY);
      expect(scale.width).toBe((scale.last - scale.first + 1) * width);
    }
  });

  it("stops days beyond it at its edges", () => {
    const scale = timeScale("month", TODAY);
    expect(xOfDay(scale, dayNumber("1990-01-01"))).toBe(0);
    expect(xOfDay(scale, dayNumber("2090-01-01"))).toBe(scale.width);
  });

  it("knows ISO weeks, across a year's end", () => {
    expect(isoWeek(dayNumber("2026-02-10"))).toBe(7);
    expect(isoWeek(dayNumber("2026-01-01"))).toBe(1);
    expect(isoWeek(dayNumber("2027-01-01"))).toBe(53);
    expect(isoWeek(dayNumber("2024-12-30"))).toBe(1);
  });

  it("heads a month's zoom with months over weeks", () => {
    const scale = timeScale("month", TODAY);
    const { top, bottom } = headerTicks(scale, xOfDay(scale, dayNumber("2026-02-02")), xOfDay(scale, dayNumber("2026-03-10")));
    expect(top.map((tick) => tick.label)).toEqual(["February 2026", "March 2026"]);
    expect(top[0]!.width).toBe(28 * 12);
    expect(bottom.map((tick) => tick.label)).toEqual(["2 Feb", "9 Feb", "16 Feb", "23 Feb", "2 Mar", "9 Mar"]);
    expect(bottom[0]!.title).toBe("Week 6, from 2 February");
    expect(bottom[0]!.x).toBe(xOfDay(scale, dayNumber("2026-02-02")));
  });

  it("heads a week's zoom with days, and a quarter's with quarters over months", () => {
    const week = timeScale("week", TODAY);
    const days = headerTicks(week, xOfDay(week, dayNumber("2026-02-27")), xOfDay(week, dayNumber("2026-03-02")));
    expect(days.bottom.map((tick) => tick.label)).toEqual(["F 27", "S 28", "S 1", "M 2"]);
    expect(days.bottom[0]!.title).toBe("Fri 27 February 2026");
    const quarter = timeScale("quarter", TODAY);
    const quarters = headerTicks(quarter, xOfDay(quarter, dayNumber("2026-03-15")), xOfDay(quarter, dayNumber("2026-04-15")));
    expect(quarters.top.map((tick) => tick.label)).toEqual(["Q1 2026", "Q2 2026"]);
    expect(quarters.top[0]!.x).toBe(xOfDay(quarter, dayNumber("2026-01-01")));
    expect(quarters.bottom.map((tick) => tick.label)).toEqual(["Mar", "Apr"]);
  });

  it("writes a day in words, with the year when it isn't this one", () => {
    expect(dayWords("2026-02-02", 2026)).toBe("2 Feb");
    expect(dayWords("2025-12-31", 2026)).toBe("31 Dec 2025");
  });
});

describe("bars", () => {
  const scale = timeScale("month", TODAY);
  const x = (day: string) => xOfDay(scale, dayNumber(day));

  it("run from the start of the first day to the end of the last", () => {
    const bar = barOf(scale, { start: "2026-02-02", end: "2026-02-13", from: "own" });
    expect(bar).toMatchObject({ kind: "bar", x: x("2026-02-02"), width: 12 * 12, left: x("2026-02-02"), right: x("2026-02-14") });
    expect(barOf(scale, { start: "2026-02-02", end: "2026-02-13", from: "sprint" }).kind).toBe("sprint");
  });

  it("are a diamond at the end of the day for an end alone, and fade out after a start alone", () => {
    const milestone = barOf(scale, { end: "2026-02-06", from: "own" });
    expect(milestone.kind).toBe("milestone");
    expect(milestone.x + milestone.width / 2).toBe(x("2026-02-07"));
    const open = barOf(scale, { start: "2026-01-12", from: "own" });
    expect(open).toMatchObject({ kind: "open", x: x("2026-01-12"), width: 14 * 12 });
  });

  it("stay wide enough to click at the widest zoom", () => {
    expect(barOf(timeScale("quarter", TODAY), { start: "2026-02-02", end: "2026-02-02", from: "own" }).width).toBe(6);
  });

  it("bracket what's planned below a parent", () => {
    expect(bracketOf(scale, { start: "2026-01-26", end: "2026-03-06" })).toEqual({ x: x("2026-01-26"), width: x("2026-03-07") - x("2026-01-26") });
  });
});

describe("arrows", () => {
  it("go out, down and in when the blocked bar starts further right", () => {
    expect(arrowPath({ x: 100, row: 0 }, { x: 160, row: 2 })).toBe(`M 100 ${ROW_HEIGHT / 2} H 110 V ${2.5 * ROW_HEIGHT} H 160`);
  });

  it("go round between the rows when it starts before the blocker ends", () => {
    expect(arrowPath({ x: 200, row: 1 }, { x: 120, row: 3 })).toBe(`M 200 ${1.5 * ROW_HEIGHT} H 210 V ${2 * ROW_HEIGHT} H 110 V ${3.5 * ROW_HEIGHT} H 120`);
    expect(arrowPath({ x: 200, row: 3 }, { x: 120, row: 1 })).toBe(`M 200 ${3.5 * ROW_HEIGHT} H 210 V ${3 * ROW_HEIGHT} H 110 V ${1.5 * ROW_HEIGHT} H 120`);
  });
});

describe("sprint strips", () => {
  const sprint = (id: string, source: "jira" | "azure-devops", start: string | null, end: string | null) => ({ id, source, name: id.split(/[\\:/]/).at(-1)!, start, end, state: null });
  const sprints = [
    sprint("jira:jira/37", "jira", "2026-02-02T08:00:00.000Z", "2026-02-13T16:00:00.000Z"),
    sprint("jira:jira/38", "jira", null, null),
    sprint("ado:azureDevOps/Phoenix\\Release 1", "azure-devops", "2026-01-05T00:00:00.000Z", "2026-03-27T00:00:00.000Z"),
    sprint("ado:azureDevOps/Phoenix\\Release 1\\Sprint 2", "azure-devops", "2026-02-16T00:00:00.000Z", "2026-02-27T00:00:00.000Z"),
    sprint("ado:azureDevOps/Phoenix\\Release 1\\Sprint 1", "azure-devops", "2026-02-02T00:00:00.000Z", "2026-02-13T00:00:00.000Z"),
    sprint("ado:azureDevOps/Atlas\\Sprint 9", "azure-devops", "2026-02-02T00:00:00.000Z", "2026-02-13T00:00:00.000Z"),
  ];

  it("are one per project in view: sprints with both dates, leaves only, in order", () => {
    const strips = sprintStrips(sprints, new Set(["jira:jira", "azure-devops:azureDevOps:Phoenix"]), TODAY);
    expect(strips.map((strip) => [strip.label, strip.bands.map((band) => band.name)])).toEqual([
      ["Jira", ["37"]],
      ["Phoenix", ["Sprint 1", "Sprint 2"]],
    ]);
    expect(strips[1]!.bands[0]).toMatchObject({ start: dayNumber("2026-02-02"), end: dayNumber("2026-02-13"), running: true });
    expect(strips[1]!.bands[1]!.running).toBe(false);
  });

  it("leave out a project nothing in view is from", () => {
    expect(sprintStrips(sprints, new Set(["azure-devops:azureDevOps:Atlas"]), TODAY).map((strip) => strip.label)).toEqual(["Atlas"]);
    expect(sprintStrips(sprints, new Set(), TODAY)).toEqual([]);
  });

  it("are one per connection of a tool, each called what its connection is (PLAN.md M40)", () => {
    const two = [...sprints, sprint("jira:work/5", "jira", "2026-02-09T08:00:00.000Z", "2026-02-20T16:00:00.000Z")];
    const connections = [
      { name: "jira", tool: "jira" as const, title: "Jira", writable: true, tokenExpiry: null },
      { name: "work", tool: "jira" as const, title: "Work", writable: true, tokenExpiry: null },
    ];
    // Items of both sites in view: a strip each, though their sprints overlap in time.
    const strips = sprintStrips(two, new Set([sprintGroupKeyOf({ system: "jira", project: "SHOP", connection: "jira" }), sprintGroupKeyOf({ system: "jira", project: "SHOP", connection: "work" })]), TODAY, connections);
    expect(strips.map((strip) => [strip.label, strip.bands.map((band) => band.name)])).toEqual([
      ["Jira", ["37"]],
      ["Work", ["5"]],
    ]);
    // Only the second site's items in view: only its sprints.
    expect(sprintStrips(two, new Set(["jira:work"]), TODAY, connections).map((strip) => strip.label)).toEqual(["Work"]);
  });
});

describe("dragging a bar", () => {
  const span = { start: "2026-02-02", end: "2026-02-13", from: "own" as const };

  it("moves both dates, across a month's end", () => {
    expect(draggedDates(span, "move", 20)).toEqual({ startDate: "2026-02-22", endDate: "2026-03-05" });
    expect(draggedDates(span, "move", -3)).toEqual({ startDate: "2026-01-30", endDate: "2026-02-10" });
  });

  it("moves one end, and never past the other", () => {
    expect(draggedDates(span, "end", 7)).toEqual({ startDate: "2026-02-02", endDate: "2026-02-20" });
    expect(draggedDates(span, "end", -30)).toEqual({ startDate: "2026-02-02", endDate: "2026-02-02" });
    expect(draggedDates(span, "start", 4)).toEqual({ startDate: "2026-02-06", endDate: "2026-02-13" });
    expect(draggedDates(span, "start", 30)).toEqual({ startDate: "2026-02-13", endDate: "2026-02-13" });
  });

  it("moves the one date a bar has", () => {
    expect(draggedDates({ end: "2026-02-06", from: "own" }, "move", 3)).toEqual({ endDate: "2026-02-09" });
    expect(draggedDates({ start: "2026-01-12", from: "own" }, "end", 2)).toEqual({ startDate: "2026-01-14" });
  });
});
