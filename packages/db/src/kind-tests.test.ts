/** A kind's last test on each cluster, as kept (kind-tests.ts; PLAN.md M33). */
import type { KindTest } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { readKindTests, writeKindTest } from "./kind-tests";
import { resetData } from "./reset";
import { createTestDb } from "./test-support";

const TEST: KindTest = {
  kind: "Qwen Code",
  context: "sluis-minikube",
  server: "https://192.168.64.2:8443",
  at: "2026-12-18T21:05:00.000Z",
  network: "addresses",
  tried: [{ host: "192.168.64.1", port: 9931, from: ["~/.qwen/settings.json"], result: "reached" }],
  held: false,
};

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

describe("a kind's tests", () => {
  it("keeps the last for each kind on each cluster, a test that couldn't run too", async () => {
    expect(await readKindTests(db)).toEqual([]);
    await writeKindTest(db, TEST);
    await writeKindTest(db, { ...TEST, kind: "Shell", tried: [] });
    const failed: KindTest = { ...TEST, at: "2026-12-18T21:10:00.000Z", tried: [], said: "The test container didn't run: pull access denied" };
    const { held: _held, ...withoutHeld } = failed;
    await writeKindTest(db, withoutHeld);
    expect(await readKindTests(db)).toHaveLength(2);
    expect(await readKindTests(db)).toContainEqual(withoutHeld);
    expect(await readKindTests(db)).toContainEqual({ ...TEST, kind: "Shell", tried: [] });
  });

  it("goes with the terminals at a reset", async () => {
    await writeKindTest(db, TEST);
    await resetData(db, ["terminals"], new Date());
    expect(await readKindTests(db)).toEqual([]);
  });
});
