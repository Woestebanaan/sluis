import { describe, expect, it } from "vitest";
import { canLook, createUpdates, downloaded, updateLine, type UpdateReport } from "./updates";

const base = { current: "0.56.0", mode: "automatic", installs: "app", lastLook: null } as const;

/** A window with the shell's invoke in it, which answers from `answers` and remembers what it was asked. */
function windowWithShell(answers: Record<string, (args?: Record<string, unknown>) => unknown>) {
  const asked: [string, Record<string, unknown> | undefined][] = [];
  const target = Object.assign(new EventTarget(), {
    __TAURI_INTERNALS__: {
      invoke: (command: string, args?: Record<string, unknown>) => {
        asked.push([command, args]);
        const answer = answers[command];
        return answer ? Promise.resolve().then(() => answer(args)) : Promise.reject(new Error(`no ${command}`));
      },
    },
  });
  return { target: target as unknown as Window, asked };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("updates, as the page has them from the shell", () => {
  it("are nothing in a browser, which has no shell", () => {
    expect(createUpdates(new EventTarget() as unknown as Window)).toBeUndefined();
  });

  it("ask the state once, and follow what the shell says after", async () => {
    const { target, asked } = windowWithShell({ update_state: () => ({ ...base, state: "idle" }) });
    const updates = createUpdates(target)!;
    let told = 0;
    updates.subscribe(() => (told += 1));
    await settle();
    expect(asked).toEqual([["update_state", undefined]]);
    expect(updates.current()).toEqual({ ...base, state: "idle" });
    target.dispatchEvent(new CustomEvent("sluis:update", { detail: { ...base, state: "downloading", version: "0.57.0", received: 10, total: 100 } }));
    expect(updates.current()).toMatchObject({ state: "downloading", version: "0.57.0" });
    // What isn't the shell's is left out.
    target.dispatchEvent(new CustomEvent("sluis:update", { detail: { state: "ready" } }));
    target.dispatchEvent(new CustomEvent("sluis:update", { detail: "ready" }));
    expect(updates.current()).toMatchObject({ state: "downloading" });
    expect(told).toBe(2);
  });

  it("send the mode, a look and the restart, and take the answer as the state", async () => {
    const { target, asked } = windowWithShell({
      update_state: () => ({ ...base, state: "idle" }),
      update_mode: (args) => ({ ...base, mode: args?.mode, state: "idle" }),
      update_look: () => ({ ...base, state: "looking" }),
      update_restart: () => ({ ...base, state: "restarting", version: "0.57.0" }),
    });
    const updates = createUpdates(target)!;
    await updates.setMode("manual");
    expect(updates.current()?.mode).toBe("manual");
    await updates.look();
    expect(updates.current()?.state).toBe("looking");
    await updates.restart();
    expect(updates.current()).toMatchObject({ state: "restarting", version: "0.57.0" });
    expect(asked.map(([command]) => command)).toEqual(["update_state", "update_mode", "update_look", "update_restart"]);
    expect(asked[1]).toEqual(["update_mode", { mode: "manual" }]);
  });

  it("say the shell's own words when it refuses", async () => {
    const { target } = windowWithShell({
      update_state: () => ({ ...base, state: "idle" }),
      update_restart: () => Promise.reject("No new version is downloaded yet, so there's nothing to restart for."),
    });
    const updates = createUpdates(target)!;
    await expect(updates.restart()).rejects.toThrow("No new version is downloaded yet, so there's nothing to restart for.");
  });
});

describe("what About says", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const line = (state: Record<string, unknown>, more: Partial<UpdateReport> = {}) => updateLine({ ...base, ...more, ...state } as UpdateReport, now);

  it("says each state in plain words", () => {
    expect(line({ state: "idle" })).toBe("sluis looks for a new version shortly after it starts.");
    expect(line({ state: "idle" }, { mode: "manual" })).toBe("sluis looks for a new version when you press Check for updates.");
    expect(line({ state: "looking" })).toBe("Looking for a new version…");
    expect(line({ state: "upToDate" }, { lastLook: now - 5 * 60_000 })).toBe("sluis 0.56.0 is the newest version. Looked 5 min ago.");
    expect(line({ state: "downloading", version: "0.57.0", received: 45, total: 100 })).toBe("Downloading sluis 0.57.0: 45%.");
    expect(line({ state: "ready", version: "0.57.0" })).toMatch(/^sluis 0.57.0 is downloaded\. Restart sluis to update/);
    expect(line({ state: "available", version: "0.57.0" }, { installs: "system" })).toBe("sluis 0.57.0 is out. Your system's own updater installs it (apt or dnf).");
    expect(line({ state: "failed", reason: "No network: sluis couldn't reach the place it looks for new versions.", offline: true })).toBe(
      "No network: sluis couldn't reach the place it looks for new versions.",
    );
    expect(line({ state: "off", reason: "A development build of sluis doesn't update itself." }, { installs: "not" })).toBe("A development build of sluis doesn't update itself.");
  });

  it("says how far a download is, by size when the whole isn't known", () => {
    expect(downloaded(0, 200)).toBe("0%");
    expect(downloaded(199, 200)).toBe("99%");
    expect(downloaded(250, 200)).toBe("100%");
    expect(downloaded(12_345_678, null)).toBe("12.3 MB so far");
  });

  it("offers a look only when none is under way and no version is on its way", () => {
    expect(["idle", "upToDate", "available", "failed"].map((state) => canLook({ ...base, state } as UpdateReport))).toEqual([true, true, true, true]);
    expect(["looking", "downloading", "ready", "restarting", "off"].map((state) => canLook({ ...base, state } as UpdateReport))).toEqual([false, false, false, false, false]);
  });
});
