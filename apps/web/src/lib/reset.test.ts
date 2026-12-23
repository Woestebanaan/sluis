import { describe, expect, it } from "vitest";
import { clearResetDone, forgetWindowChoices, noteResetDone, readResetDone, RESET_TOO_LONG, RESET_WAIT_MS, waitForNextRun } from "./reset";

/** Storage as a browser has it, in memory. */
function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

describe("forgetWindowChoices", () => {
  it("forgets every choice of ours, in both storages, and the menu's cookie, and leaves what isn't ours", () => {
    const local = memoryStorage({ "planner.lastView": "{}", "planner.viewTools": "{}", "someone.else": "kept" });
    const session = memoryStorage({ "planner.lastConversation": "x" });
    const page = { cookie: "" };
    expect(forgetWindowChoices([local, session], page)).toBe(3);
    expect([local.length, local.getItem("someone.else"), session.length]).toEqual([1, "kept", 0]);
    expect(page.cookie).toBe("sidebar_state=; path=/; max-age=0");
  });

  it("goes on past storage the browser blocks", () => {
    const blocked = { get length(): number {
      throw new Error("SecurityError");
    } } as unknown as Storage;
    const local = memoryStorage({ "planner.detailsWidth": "420" });
    expect(forgetWindowChoices([blocked, local], { cookie: "" })).toBe(1);
  });
});

describe("what the reset did", () => {
  it("is kept for the next page and then forgotten", () => {
    const session = memoryStorage();
    noteResetDone("Chats are gone.", session);
    expect(readResetDone(session)).toBe("Chats are gone.");
    clearResetDone(session);
    expect(readResetDone(session)).toBeUndefined();
  });
});

describe("waitForNextRun", () => {
  /** A clock that moves only when the wait sleeps. */
  const clock = () => {
    let at = 0;
    return { now: () => at, sleep: async (ms: number) => void (at += ms) };
  };

  it("waits through the run before and the time nothing answers, until another run answers", async () => {
    const answers: (string | Error)[] = ["run-1", new Error("Couldn't reach the api."), new Error("Couldn't reach the api."), "run-2"];
    let asked = 0;
    const status = async () => {
      const answer = answers[asked++];
      if (answer instanceof Error) throw answer;
      return { run: answer ?? "run-2" };
    };
    await waitForNextRun("run-1", { status, ...clock() });
    expect(asked).toBe(4);
  });

  it("gives up with what to do when sluis doesn't come back", async () => {
    const time = clock();
    await expect(waitForNextRun("run-1", { status: async () => Promise.reject(new Error("down")), ...time })).rejects.toThrow(RESET_TOO_LONG);
    expect(time.now()).toBeGreaterThanOrEqual(RESET_WAIT_MS);
  });
});
