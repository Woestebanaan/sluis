/** Whether a cluster holds a terminal to its network, as kept (cluster-networks.ts; PLAN.md M31): what was found last, and a test that couldn't tell beside it. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { readClusterNetworks, writeClusterNetwork } from "./cluster-networks";
import { createTestDb } from "./test-support";

const MINIKUBE = { context: "sluis-minikube", server: "https://192.168.64.2:8443" };

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

describe("a cluster's network", () => {
  it("is what was found last, by a test or a terminal, for each context at its address", async () => {
    expect(await readClusterNetworks(db)).toEqual([]);
    await writeClusterNetwork(db, { ...MINIKUBE, held: true, at: "2026-12-18T10:00:00.000Z", by: "test" });
    await writeClusterNetwork(db, { ...MINIKUBE, held: false, at: "2026-12-18T11:00:00.000Z", by: "terminal" });
    await writeClusterNetwork(db, { ...MINIKUBE, server: "https://192.168.64.9:8443", held: true, at: "2026-12-18T12:00:00.000Z", by: "test" });
    const found = await readClusterNetworks(db);
    expect(found).toHaveLength(2);
    expect(found).toContainEqual({ ...MINIKUBE, held: false, at: "2026-12-18T11:00:00.000Z", by: "terminal" });
  });

  it("keeps what was known when a test couldn't tell, with why beside it, and drops the why once one can", async () => {
    await writeClusterNetwork(db, { ...MINIKUBE, said: "The test container couldn't start.", at: "2026-12-18T09:00:00.000Z", by: "test" });
    expect(await readClusterNetworks(db)).toEqual([{ ...MINIKUBE, said: "The test container couldn't start.", at: "2026-12-18T09:00:00.000Z", by: "test" }]);

    await writeClusterNetwork(db, { ...MINIKUBE, held: false, at: "2026-12-18T10:00:00.000Z", by: "terminal" });
    await writeClusterNetwork(db, { ...MINIKUBE, said: "The cluster didn't answer.", at: "2026-12-18T11:00:00.000Z", by: "test" });
    expect(await readClusterNetworks(db)).toEqual([{ ...MINIKUBE, held: false, said: "The cluster didn't answer.", at: "2026-12-18T10:00:00.000Z", by: "terminal" }]);

    await writeClusterNetwork(db, { ...MINIKUBE, held: true, at: "2026-12-18T12:00:00.000Z", by: "test" });
    expect(await readClusterNetworks(db)).toEqual([{ ...MINIKUBE, held: true, at: "2026-12-18T12:00:00.000Z", by: "test" }]);
  });
});
