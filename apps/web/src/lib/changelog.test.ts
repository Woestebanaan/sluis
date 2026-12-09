import { describe, expect, it } from "vitest";
import { changelogEntries, compareVersions, entriesBetween, entryFor } from "./changelog";

const CHANGELOG = `# What's new in sluis

Each version, newest first.

## Unreleased

- Something not tagged yet.

## 0.58.0 — 2026-12-20

- **Faster**: the board opens in half the time.

## v0.57.1 (2026-12-14)

A fix.

### Fixed

- The list scrolled back to the top.

## 0.57.0

- Updates, the way VS Code does them.
`;

describe("the changelog", () => {
  it("reads an entry per version, newest first, without what isn't tagged yet", () => {
    expect(changelogEntries(CHANGELOG)).toEqual([
      { version: "0.58.0", after: "2026-12-20", body: "- **Faster**: the board opens in half the time." },
      { version: "0.57.1", after: "(2026-12-14)", body: "A fix.\n\n### Fixed\n\n- The list scrolled back to the top." },
      { version: "0.57.0", after: "", body: "- Updates, the way VS Code does them." },
    ]);
  });

  it("has nothing in a file without versions", () => {
    expect(changelogEntries("# What's new\n\n## Unreleased\n\n- Soon.\n")).toEqual([]);
    expect(changelogEntries("")).toEqual([]);
  });

  it("orders versions by their numbers, not as text", () => {
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("0.57.0", "0.57.0")).toBe(0);
    expect(compareVersions("v0.57.0", "0.57.0")).toBe(0);
    expect(compareVersions("0.57.0", "1.0.0")).toBe(-1);
    expect(compareVersions("0.58.0-rc.1", "0.58.0")).toBe(-1);
    expect(compareVersions("0.58.0", "0.58.0-rc.1")).toBe(1);
  });

  it("shows what came after the version that opened the folder before, up to the one that runs", () => {
    const entries = changelogEntries(CHANGELOG);
    expect(entriesBetween(entries, "0.56.0", "0.58.0").map((entry) => entry.version)).toEqual(["0.58.0", "0.57.1", "0.57.0"]);
    expect(entriesBetween(entries, "0.57.0", "0.57.1").map((entry) => entry.version)).toEqual(["0.57.1"]);
    // Nothing for the same version, nor for going back to an older one.
    expect(entriesBetween(entries, "0.58.0", "0.58.0")).toEqual([]);
    expect(entriesBetween(entries, "0.58.0", "0.57.0")).toEqual([]);
  });

  it("finds the entry of the version that runs, or the newest before it", () => {
    const entries = changelogEntries(CHANGELOG);
    expect(entryFor(entries, "0.57.1")?.version).toBe("0.57.1");
    expect(entryFor(entries, "0.57.5")?.version).toBe("0.57.1");
    expect(entryFor(entries, "0.56.0")).toBeUndefined();
  });
});
