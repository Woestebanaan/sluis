import { RUN_CANCEL_REASON } from "@tanstack/ai";
import { describe, expect, it } from "vitest";
import { keepRunning, RunningTurns, type Ending } from "./turns";

/** A turn's chunks, one every few milliseconds, as a model's would come. */
async function* slowly(count: number, seen: number[]) {
  for (let index = 0; index < count; index++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(index);
    yield index;
  }
}

const ended = () => {
  let resolve!: (ending: Omit<Ending, "stopped">) => void;
  const promise = new Promise<Omit<Ending, "stopped">>((done) => (resolve = done));
  return { promise, onEnd: (ending: Omit<Ending, "stopped">) => resolve(ending) };
};

describe("a turn kept running", () => {
  it("hands the page every chunk while it reads, and says it was seen", async () => {
    const produced: number[] = [];
    const end = ended();
    const read: number[] = [];
    for await (const chunk of keepRunning(slowly(4, produced), { onEnd: end.onEnd })) read.push(chunk);
    expect(read).toEqual([0, 1, 2, 3]);
    expect(await end.promise).toEqual({ unseen: false });
  });

  it("goes on to its end when the page stops reading, and says nobody saw it", async () => {
    const produced: number[] = [];
    const end = ended();
    let unseen = 0;
    const iterator = keepRunning(slowly(6, produced), { onEnd: end.onEnd, onUnseen: () => unseen++ })[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ value: 0, done: false });
    // What toServerSentEventsResponse does when the response is cancelled: the page is gone.
    expect(await iterator.return!()).toEqual({ value: undefined, done: true });
    expect(await end.promise).toEqual({ unseen: true });
    expect(produced).toEqual([0, 1, 2, 3, 4, 5]);
    expect(unseen).toBe(1);
  });

  it("passes a failure on to a page that's reading, and still ends", async () => {
    async function* failing() {
      yield 1;
      throw new Error("The model went away.");
    }
    const end = ended();
    const read: number[] = [];
    await expect(async () => {
      for await (const chunk of keepRunning(failing(), { onEnd: end.onEnd })) read.push(chunk);
    }).rejects.toThrow("The model went away.");
    expect(read).toEqual([1]);
    expect((await end.promise).error).toBeInstanceOf(Error);
  });
});

describe("the turns running", () => {
  it("stop one by its conversation, as an explicit cancel", () => {
    const turns = new RunningTurns();
    const controller = new AbortController();
    const turn = turns.start("t1", controller);
    expect(turns.stop("t1")).toBe(true);
    expect(controller.signal.reason).toBe(RUN_CANCEL_REASON);
    expect(turn.stopped()).toBe(true);
    expect(turns.stop("t1")).toBe(false);
  });

  it("stop the turn still running when the conversation asks again", () => {
    const turns = new RunningTurns();
    const first = new AbortController();
    const old = turns.start("t1", first);
    const fresh = turns.start("t1", new AbortController());
    expect(first.signal.aborted).toBe(true);
    expect(old.stopped()).toBe(true);
    // The old turn ending doesn't forget the new one.
    old.end();
    expect(turns.size).toBe(1);
    fresh.end();
    expect(turns.size).toBe(0);
  });
});
