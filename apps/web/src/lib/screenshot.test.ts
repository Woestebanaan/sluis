import { beforeEach, describe, expect, it, vi } from "vitest";

const domToBlob = vi.fn<(node: unknown, options: Record<string, unknown>) => Promise<Blob>>(async () => new Blob(["png"], { type: "image/png" }));
vi.mock("modern-screenshot", () => ({ domToBlob }));

const { takeScreenshot } = await import("./screenshot");

/** Enough of a window for takeScreenshot: its body, its size and its sharpness. */
const target = { document: { body: "the body" }, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2 } as unknown as Window;

describe("takeScreenshot", () => {
  beforeEach(() => domToBlob.mockClear());

  it("draws the whole window at the screen's sharpness, scrolled as it is, without the body's own margin", async () => {
    await takeScreenshot(target);
    const [node, options] = domToBlob.mock.calls[0]!;
    expect(node).toBe("the body");
    expect(options).toMatchObject({ type: "image/png", width: 1280, height: 800, scale: 2, features: { restoreScrollPosition: true }, style: { margin: "0" } });
  });
});
