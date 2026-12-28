import { describe, expect, it } from "vitest";
import { duplicateOf, pairKey } from "./duplicates";
import { sampleItems } from "./sample";
import type { WorkItem } from "./schemas";

const sample = (id: string): WorkItem => sampleItems.find((item) => item.id === id)!;
const madeAt = (item: WorkItem, createdAt: string, externalId = item.source.externalId): WorkItem => ({ ...item, createdAt, source: { ...item.source, externalId } });

describe("pairKey", () => {
  it("is the same whichever item comes first", () => {
    expect(pairKey("ado:azureDevOps/1231", "jira:jira/SHOP-14")).toBe(pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231"));
  });
});

describe("duplicateOf", () => {
  it("makes the newer item the duplicate of the older one, whichever is given first", () => {
    const older = madeAt(sample("ado:azureDevOps/1207"), "2026-04-22T10:00:00.000Z");
    const newer = madeAt(sample("ado:azureDevOps/1231"), "2026-10-02T10:00:00.000Z");
    expect(duplicateOf(older, newer)).toEqual({ duplicate: newer, original: older });
    expect(duplicateOf(newer, older)).toEqual({ duplicate: newer, original: older });
  });

  it("goes by the number in the id when both were made at the same moment, not by the id as text", () => {
    const at = "2026-04-22T10:00:00.000Z";
    const nine = madeAt(sample("ado:azureDevOps/1207"), at, "999");
    const thousand = madeAt(sample("ado:azureDevOps/1231"), at, "1000");
    expect(duplicateOf(thousand, nine).duplicate).toBe(thousand);
    expect(duplicateOf(nine, thousand).duplicate).toBe(thousand);
  });
});
