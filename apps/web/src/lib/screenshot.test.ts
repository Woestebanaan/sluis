import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const domToBlob = vi.fn<(node: unknown, options: Record<string, unknown>) => Promise<Blob>>(async () => new Blob(["drawn"], { type: "image/png" }));
vi.mock("modern-screenshot", () => ({ domToBlob }));

const { takeScreenshot } = await import("./screenshot");

/** Enough of an animation for takeScreenshot: running, and ending at `endTime` (Infinity goes on for ever). */
const animation = (endTime: number, finished: Promise<unknown> = new Promise(() => undefined)) => ({ playState: "running", effect: { getComputedTiming: () => ({ endTime }) }, finished });

/** Enough of a window for takeScreenshot: its root and body, what moves, its size and sharpness, frames and timers, and a shell when given one. */
function windowWith(invoke?: (command: string) => Promise<unknown>, animations: unknown[] = []) {
  const dataset: Record<string, string> = {};
  const target = {
    document: { body: "the body", documentElement: { dataset }, getAnimations: () => animations },
    setTimeout: (done: () => void, wait: number) => setTimeout(done, wait),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 2,
    requestAnimationFrame: (frame: (time: number) => void) => frame(0),
    ...(invoke && { __TAURI_INTERNALS__: { invoke } }),
  };
  return { target: target as unknown as Window, dataset };
}

describe("takeScreenshot", () => {
  beforeEach(() => {
    domToBlob.mockClear();
    vi.stubGlobal("createImageBitmap", async () => ({ width: 2560, height: 1600, close: () => undefined }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("takes the window's own pixels from the shell, with tooltips hidden while it does", async () => {
    let hidden: boolean | undefined;
    const { target, dataset } = windowWith(async (command) => {
      expect(command).toBe("screenshot");
      hidden = "screenshot" in dataset;
      return new Uint8Array([137, 80, 78, 71]).buffer;
    });
    const shot = await takeScreenshot(target);
    expect(hidden).toBe(true);
    expect("screenshot" in dataset).toBe(false);
    expect(shot).toMatchObject({ width: 2560, height: 1600 });
    expect(shot.drawn).toBeUndefined();
    expect(new Uint8Array(await shot.image.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(domToBlob).not.toHaveBeenCalled();
  });

  it("waits for a dialog that's closing, and not for a spinner", async () => {
    let gone!: () => void;
    const closing = animation(200, new Promise<void>((done) => (gone = done)));
    const invoke = vi.fn(async () => new Uint8Array([137]).buffer);
    const taken = takeScreenshot(windowWith(invoke, [closing, animation(Infinity)]).target);
    await new Promise((done) => setTimeout(done, 20));
    expect(invoke).not.toHaveBeenCalled();
    gone();
    await taken;
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("draws the page itself in a browser, scrolled as it is, without the body's own margin, and says so", async () => {
    const shot = await takeScreenshot(windowWith().target);
    const [node, options] = domToBlob.mock.calls[0]!;
    expect(node).toBe("the body");
    expect(options).toMatchObject({ type: "image/png", width: 1280, height: 800, scale: 2, features: { restoreScrollPosition: true }, style: { margin: "0" } });
    expect(shot.drawn).toMatch(/not the same pixels/);
  });

  it("draws the page itself when the shell's fails, and says why", async () => {
    const shot = await takeScreenshot(windowWith(async () => Promise.reject(new Error("WebKit didn't take the screenshot"))).target);
    expect(domToBlob).toHaveBeenCalledTimes(1);
    expect(shot.drawn).toMatch(/^The window's own screenshot failed \(WebKit didn't take the screenshot\)/);
  });
});
