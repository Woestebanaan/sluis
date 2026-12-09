/** The notifications that wait for the shell (PLAN.md M27, step 8): numbered, waited for, and only the last few kept. */
import type { ShellNotification } from "@planner/core";
import { describe, expect, it } from "vitest";
import { createOutbox } from "./notifications";

const one = (title: string): ShellNotification => ({ title, body: "", open: { to: "app" } });

describe("the notifications that wait for the shell", () => {
  it("answers at once with those after the number it's given, and the number to ask after next", async () => {
    const outbox = createOutbox();
    outbox.show(one("first"));
    outbox.show(one("second"));
    expect(await outbox.after(0, { waitMs: 10_000 })).toEqual({ notifications: [{ ...one("first"), seq: 1 }, { ...one("second"), seq: 2 }], next: 2 });
    expect(await outbox.after(1, { waitMs: 10_000 })).toEqual({ notifications: [{ ...one("second"), seq: 2 }], next: 2 });
  });

  it("waits for the next one when there's none yet, and says none after the wait", async () => {
    const outbox = createOutbox();
    outbox.show(one("first"));
    const waiting = outbox.after(1, { waitMs: 10_000 });
    setTimeout(() => outbox.show(one("second")), 20);
    expect(await waiting).toEqual({ notifications: [{ ...one("second"), seq: 2 }], next: 2 });
    const started = Date.now();
    expect(await outbox.after(2, { waitMs: 50 })).toEqual({ notifications: [], next: 2 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });

  it("stops waiting when the question goes away", async () => {
    const outbox = createOutbox();
    const gone = new AbortController();
    const waiting = outbox.after(0, { waitMs: 10_000, signal: gone.signal });
    gone.abort();
    expect(await waiting).toEqual({ notifications: [], next: 0 });
    expect(await outbox.after(0, { waitMs: 10_000, signal: gone.signal })).toEqual({ notifications: [], next: 0 });
  });

  it("keeps only the last twenty, and gives a number from before this process all of them", async () => {
    const outbox = createOutbox();
    for (let n = 1; n <= 25; n += 1) outbox.show(one(`n${n}`));
    const all = await outbox.after(0, { waitMs: 10 });
    expect(all.notifications.map((notification) => notification.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 6));
    expect(all.next).toBe(25);
    expect((await outbox.after(99, { waitMs: 10 })).notifications).toHaveLength(20);
  });
});
