/** Tests of disk-image-window.mjs: the `.DS_Store` it writes is read back, and the picture beside it fits the window. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WINDOW, windowSettings } from "./disk-image-window.mjs";

/** The records of a `.DS_Store`, by walking its blocks as the Finder does: the root, the tree's own block, its one leaf. */
function records(file) {
  const at = (place) => file.subarray(4 + place);
  expect(file.toString("latin1", 4, 8)).toBe("Bud1");
  const root = at(file.readUInt32BE(8));
  const block = (number) => {
    const where = root.readUInt32BE(8 + 4 * number);
    return at(where & ~0x1f).subarray(0, 2 ** (where & 0x1f));
  };
  // After the 256 places of blocks: how many names there are, and the one, with its block's number.
  const names = root.subarray(8 + 4 * 256);
  expect([names.readUInt32BE(0), names.toString("latin1", 5, 9)]).toEqual([1, "DSDB"]);
  const leaf = block(block(names.readUInt32BE(9)).readUInt32BE(0));
  const found = [];
  let next = 8;
  for (let left = leaf.readUInt32BE(4); left > 0; left -= 1) {
    const letters = 2 * leaf.readUInt32BE(next);
    const file = Buffer.from(leaf.subarray(next + 4, next + 4 + letters)).swap16().toString("utf16le");
    next += 4 + letters;
    const [what, kind] = [leaf.toString("latin1", next, next + 4), leaf.toString("latin1", next + 4, next + 8)];
    next += 8;
    const length = kind === "blob" ? leaf.readUInt32BE(next) : 4;
    if (kind === "blob") next += 4;
    found.push({ file, what, value: leaf.subarray(next, next + length) });
    next += length;
  }
  return found;
}

describe("the disk image's window", () => {
  // Property lists are made and read with macOS's own plutil; only a Mac makes a disk image.
  it.skipIf(process.platform !== "darwin")("says where the icons go, how large the window is and which picture is behind them", () => {
    const made = new Date("2026-12-29T20:00:00Z");
    const read = records(windowSettings({ app: "sluis.app", applications: "Applications", behind: { volume: "sluis", volumeMade: made, file: ".background.png", fileMade: made, fileNumber: 21 } }));
    // The Finder looks a file up in this order.
    expect(read.map(({ file, what }) => `${file} ${what}`)).toEqual([". bwsp", ". icvl", ". icvp", ". vSrn", "Applications Iloc", "sluis.app Iloc"]);

    const value = (file, what) => read.find((record) => record.file === file && record.what === what).value;
    const place = (file) => ({ x: value(file, "Iloc").readUInt32BE(0), y: value(file, "Iloc").readUInt32BE(4) });
    expect([place("sluis.app"), place("Applications")]).toEqual([WINDOW.app, WINDOW.applications]);

    const plist = (what, key) => execFileSync("plutil", ["-extract", key, "raw", "-o", "-", "-"], { input: value(".", what), encoding: "utf8" }).trim();
    expect(plist("bwsp", "WindowBounds")).toMatch(/\{660, 442\}\}$/);
    expect(plist("bwsp", "ShowToolbar")).toBe("false");
    expect(Number(plist("icvp", "iconSize"))).toBe(WINDOW.icon);
    const alias = Buffer.from(plist("icvp", "backgroundImageAlias"), "base64");
    expect(alias.readUInt16BE(4)).toBe(alias.length);
    expect(alias.includes("/Volumes/sluis")).toBe(true);
    expect(alias.includes("/.background.png")).toBe(true);
  });

  it("has a picture of its own size, with two pixels to a point: draw-disk-image.mjs draws it again", () => {
    const png = readFileSync(new URL("disk-image.png", import.meta.url));
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({ width: 2 * WINDOW.width, height: 2 * WINDOW.height });
    // 144 to the inch, counted in metres. Without it the Finder shows the picture twice as large.
    const density = png.indexOf("pHYs", 0, "latin1");
    expect(density).toBeGreaterThan(0);
    expect(png.readUInt32BE(density + 4)).toBe(5669);
  });
});
