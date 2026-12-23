/** The one-at-a-time queue the stores share (turns.ts). */
import { describe, expect, it } from "vitest";
import { turns } from "./turns";

describe("turns", () => {
  it("run one after another in the order asked, and one that fails doesn't stop the next", async () => {
    const inTurn = turns();
    const done: string[] = [];
    let go = (): void => undefined;
    const waited = new Promise<void>((resolve) => (go = resolve));
    const slow = inTurn(async () => {
      await waited;
      done.push("slow");
    });
    const failing = inTurn(() => Promise.reject(new Error("no")));
    const quick = inTurn(async () => done.push("quick"));
    expect(done).toEqual([]);
    go();
    await expect(failing).rejects.toThrow("no");
    await Promise.all([slow, quick]);
    expect(done).toEqual(["slow", "quick"]);
  });
});
