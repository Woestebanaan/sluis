import { describe, expect, it } from "vitest";
import { addDays, dayNumber, dayOfNumber, planSpan, roomBetween, weekdayOfNumber } from "./dates";
import { criticalPath, type PlannedItem } from "./plan";

const item = (id: string, start: string, end: string): PlannedItem => ({ id, start, end });

describe("days as numbers", () => {
  it("go there and back, across months and leap days", () => {
    expect(dayOfNumber(dayNumber("2026-11-19"))).toBe("2026-11-19");
    expect(addDays("2028-02-28", 2)).toBe("2028-03-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("know the weekday: 19 November 2026 is a Thursday", () => {
    expect(weekdayOfNumber(dayNumber("2026-11-19"))).toBe(3);
    expect(weekdayOfNumber(dayNumber("2026-11-22"))).toBe(6);
    expect(weekdayOfNumber(dayNumber("1969-12-29"))).toBe(0);
  });
});

describe("the room between an end and a start", () => {
  it("is 0 for the next day, in calendar days", () => {
    expect(roomBetween("2026-11-19", "2026-11-20", "calendar")).toBe(0);
    expect(roomBetween("2026-11-19", "2026-11-24", "calendar")).toBe(4);
    expect(roomBetween("2026-11-19", "2026-11-19", "calendar")).toBe(-1);
    expect(roomBetween("2026-11-19", "2026-11-12", "calendar")).toBe(-8);
  });

  it("leaves weekends out in working days: Friday to Monday is no room", () => {
    expect(roomBetween("2026-11-20", "2026-11-23", "working")).toBe(0);
    expect(roomBetween("2026-11-20", "2026-11-23", "calendar")).toBe(2);
    expect(roomBetween("2026-11-19", "2026-11-24", "working")).toBe(2);
    expect(roomBetween("2026-11-20", "2026-11-20", "working")).toBe(-1);
    // Two weeks back: ten working days and the day itself.
    expect(roomBetween("2026-11-20", "2026-11-06", "working")).toBe(-11);
  });

  it("counts an end on a weekend as the Friday before, and a start as the Monday after", () => {
    expect(roomBetween("2026-11-21", "2026-11-23", "working")).toBe(0);
    expect(roomBetween("2026-11-20", "2026-11-22", "working")).toBe(0);
    expect(roomBetween("2026-11-22", "2026-11-25", "working")).toBe(2);
  });
});

describe("planSpan", () => {
  it("uses an item's own dates, even one of them, before its sprint's", () => {
    const sprint = { id: "s", name: "Sprint 1", start: "2026-11-02", end: "2026-11-13" };
    expect(planSpan({ startDate: "2026-11-09", endDate: "2026-11-20", sprint })).toEqual({ start: "2026-11-09", end: "2026-11-20", from: "own" });
    expect(planSpan({ endDate: "2026-11-20", sprint })).toEqual({ end: "2026-11-20", from: "own" });
    expect(planSpan({ sprint })).toEqual({ start: "2026-11-02", end: "2026-11-13", from: "sprint" });
  });

  it("has none for an item without dates in a sprint without both", () => {
    expect(planSpan({})).toBeUndefined();
    expect(planSpan({ sprint: { id: "s", name: "Sprint 1", start: "2026-11-02" } })).toBeUndefined();
  });

  it("turns a start after its end around", () => {
    expect(planSpan({ startDate: "2026-11-20", endDate: "2026-11-09" })).toEqual({ start: "2026-11-09", end: "2026-11-20", from: "own" });
  });
});

describe("criticalPath", () => {
  // a → b → d is tight; c → d has four days of room; e stands apart and ends earlier.
  const items = [
    item("a", "2026-11-02", "2026-11-06"),
    item("b", "2026-11-07", "2026-11-13"),
    item("c", "2026-11-02", "2026-11-09"),
    item("d", "2026-11-14", "2026-11-20"),
    item("e", "2026-11-02", "2026-11-04"),
  ];
  const links = [
    { from: "a", to: "b" },
    { from: "b", to: "d" },
    { from: "c", to: "d" },
  ];

  it("has nothing to say without items", () => {
    expect(criticalPath([], [], { days: "calendar" })).toEqual({ end: null, path: [], links: [], rooms: {}, circles: [] });
  });

  it("ends at the last item to end, and finds the chain without room", () => {
    const result = criticalPath(items, links, { days: "calendar" });
    expect(result.end).toBe("d");
    expect(result.path).toEqual([
      { id: "a", room: 0 },
      { id: "b", room: 0 },
      { id: "d", room: 0 },
    ]);
    expect(result.links).toEqual([
      { from: "a", to: "b", room: 0 },
      { from: "b", to: "d", room: 0 },
    ]);
    // c can slip four days before d has to; e isn't on a chain to d.
    expect(result.rooms).toEqual({ a: 0, b: 0, c: 4, d: 0 });
    expect(result.circles).toEqual([]);
  });

  it("ends at the item asked for, when it's planned", () => {
    const result = criticalPath(items, links, { end: "b", days: "calendar" });
    expect(result.end).toBe("b");
    expect(result.path.map((step) => step.id)).toEqual(["a", "b"]);
    expect(criticalPath(items, links, { end: "nowhere", days: "calendar" }).end).toBe("d");
  });

  it("has only the end item when nothing blocks it, or everything has room", () => {
    expect(criticalPath(items, [], { days: "calendar" }).path).toEqual([]);
    const roomy = criticalPath([item("a", "2026-11-02", "2026-11-03"), item("d", "2026-11-14", "2026-11-20")], [{ from: "a", to: "d" }], { days: "calendar" });
    expect(roomy.path).toEqual([]);
    expect(roomy.rooms).toEqual({ a: 10, d: 0 });
  });

  it("counts room in working days when asked: a weekend between two items is no room", () => {
    const friday = item("a", "2026-11-16", "2026-11-20");
    const monday = item("b", "2026-11-23", "2026-11-27");
    const link = [{ from: "a", to: "b" }];
    expect(criticalPath([friday, monday], link, { days: "calendar" }).path).toEqual([]);
    expect(criticalPath([friday, monday], link, { days: "calendar" }).rooms).toEqual({ a: 2, b: 0 });
    expect(criticalPath([friday, monday], link, { days: "working" }).path).toEqual([
      { id: "a", room: 0 },
      { id: "b", room: 0 },
    ]);
  });

  it("calls an item that starts before its blocker ends critical, with room below zero", () => {
    const result = criticalPath([item("a", "2026-11-02", "2026-11-12"), item("b", "2026-11-09", "2026-11-20")], [{ from: "a", to: "b" }], { days: "calendar" });
    expect(result.path).toEqual([
      { id: "a", room: -4 },
      { id: "b", room: 0 },
    ]);
    expect(result.links).toEqual([{ from: "a", to: "b", room: -4 }]);
  });

  it("takes the least room when an item blocks two others", () => {
    const result = criticalPath(
      [item("a", "2026-11-02", "2026-11-06"), item("b", "2026-11-10", "2026-11-13"), item("c", "2026-11-07", "2026-11-13"), item("d", "2026-11-14", "2026-11-20")],
      [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
        { from: "b", to: "d" },
        { from: "c", to: "d" },
      ],
      { days: "calendar" },
    );
    expect(result.rooms).toEqual({ a: 0, b: 0, c: 0, d: 0 });
    expect(result.path.map((step) => step.id)).toEqual(["a", "c", "b", "d"]);
    // a → b has three days of room, so that link isn't on the path though both its ends are.
    expect(result.links).toEqual([
      { from: "a", to: "c", room: 0 },
      { from: "b", to: "d", room: 0 },
      { from: "c", to: "d", room: 0 },
    ]);
  });

  it("leaves out links that go round in a circle, and names the circle", () => {
    const result = criticalPath(
      [...items, item("x", "2026-11-02", "2026-11-03"), item("y", "2026-11-04", "2026-11-05")],
      [...links, { from: "x", to: "y" }, { from: "y", to: "x" }, { from: "y", to: "d" }, { from: "a", to: "a" }],
      { days: "calendar" },
    );
    expect(result.circles).toEqual([["a"], ["x", "y"]]);
    expect(result.path.map((step) => step.id)).toEqual(["a", "b", "d"]);
    // y → d still counts: only the links inside the circle are left out.
    expect(result.rooms.y).toBe(8);
  });

  it("ignores links to items it wasn't given, and the same link twice", () => {
    const result = criticalPath(items, [...links, { from: "a", to: "b" }, { from: "ghost", to: "d" }, { from: "a", to: "ghost" }], { days: "calendar" });
    expect(result.links).toHaveLength(2);
  });

  it("handles a long chain without running out of stack", () => {
    const chain = Array.from({ length: 20_000 }, (_, index) => item(`i${String(index).padStart(5, "0")}`, addDays("2026-01-01", index), addDays("2026-01-01", index)));
    const chainLinks = chain.slice(1).map((next, index) => ({ from: chain[index]!.id, to: next.id }));
    const result = criticalPath(chain, chainLinks, { days: "calendar" });
    expect(result.path).toHaveLength(20_000);
    expect(result.circles).toEqual([]);
  });
});
