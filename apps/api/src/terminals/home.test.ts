/**
 * Update originals (home.ts; PLAN.md M31, "How the work comes home"; CLAUDE.md, hard rule 9) on
 * folders of the test's own: where a file goes home and what's refused, what's in my folder now
 * held against what went in, and the write itself from a tar, beside the file first and then in
 * it whole, with nothing left beside it and mine as it was when a write is cut short.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tarEnd, tarHeader, tarPadding } from "@planner/clusters";
import type { CopiedFolder } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Manifest } from "./folders";
import { homeLook, homeOf, homeWriter, lookHere } from "./home";

let mine: string;
let shop: string;
let folders: CopiedFolder[];
/** What went in at the start: readme.md and src/app.ts, as they were then. */
let manifest: Manifest;

const write = (at: string, text: string) => {
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
};
const went = (at: string): Manifest[number] => {
  const about = statSync(path.join(mine, at));
  return [at, about.size, Math.floor(about.mtimeMs / 1000)];
};

beforeEach(() => {
  // Its real path: on a Mac the temporary folder is reached through a link.
  mine = realpathSync(mkdtempSync(path.join(tmpdir(), "sluis-home-")));
  shop = path.join(mine, "shop");
  write(path.join(shop, "readme.md"), "# Shop\n");
  write(path.join(shop, "src/app.ts"), "export {};\n");
  // An hour ago, so a write in the test is another second.
  const before = new Date(Date.now() - 3_600_000);
  for (const at of ["readme.md", "src/app.ts"]) utimesSync(path.join(shop, at), before, before);
  folders = [{ name: "shop", path: shop, files: 2, bytes: 18 }];
  manifest = [went("shop/readme.md"), went("shop/src/app.ts")];
});
afterEach(() => rmSync(mine, { recursive: true, force: true }));

/** A tar of files, as a container's tar would write them. */
function tarOf(files: Record<string, string>, runs: readonly string[] = []): Buffer {
  const parts: Buffer[] = [];
  for (const [at, text] of Object.entries(files)) {
    const bytes = Buffer.from(text);
    parts.push(tarHeader({ path: at, type: "file", size: bytes.length, runs: runs.includes(at), mtime: 0 }), bytes, tarPadding(bytes.length));
  }
  parts.push(tarEnd());
  return Buffer.concat(parts);
}

/** Every name in a folder and under it, the hidden ones too. */
const everything = (root: string): string[] => readdirSync(root, { recursive: true, encoding: "utf8" }).sort();

describe("where a file goes home", () => {
  it("is the same place in the folder it was copied from", () => {
    expect(homeOf(folders, "shop/src/app.ts")).toEqual({ root: shop, parts: ["src", "app.ts"] });
  });

  it("is nowhere for a file outside a copied folder, the folder itself, a .git, or a name that leaves /workspace", () => {
    expect(homeOf(folders, "notes.txt")).toEqual({ why: expect.stringContaining("isn't in a folder that was copied in") });
    expect(homeOf(folders, "other/notes.txt")).toEqual({ why: expect.stringContaining("isn't in a folder that was copied in") });
    expect(homeOf(folders, "shop")).toEqual({ why: expect.stringContaining("isn't in a folder that was copied in") });
    expect(homeOf(folders, "shop/.git/config")).toEqual({ why: "It's in a .git, which Update originals never writes." });
    expect(homeOf(folders, "shop/sub/.git/hooks/pre-commit")).toEqual({ why: "It's in a .git, which Update originals never writes." });
    expect(homeOf(folders, "../etc/passwd")).toEqual({ why: "Its name isn't one sluis writes in a folder of yours." });
    expect(homeOf(folders, "shop/../../etc/passwd")).toEqual({ why: "Its name isn't one sluis writes in a folder of yours." });
  });
});

describe("what's in my folder now", () => {
  const at = (inside: string) => inside.split("/");

  it("is nothing for a new file, and the file as it went in for a changed one", async () => {
    expect(await lookHere(shop, at("src/new.ts"), undefined)).toEqual({ to: path.join(shop, "src/new.ts"), state: "made" });
    expect(await lookHere(shop, at("new/deeper/file.ts"), undefined)).toEqual({ to: path.join(shop, "new/deeper/file.ts"), state: "made" });
    expect(await lookHere(shop, at("readme.md"), { size: manifest[0]![1], mtime: manifest[0]![2] })).toEqual({ to: path.join(shop, "readme.md"), state: "replaces" });
  });

  it("is mine when it changed, went or came since the start", async () => {
    write(path.join(shop, "readme.md"), "# Shop, mine\n");
    expect(await lookHere(shop, at("readme.md"), { size: manifest[0]![1], mtime: manifest[0]![2] })).toMatchObject({ state: "yours", here: "changed" });
    rmSync(path.join(shop, "src/app.ts"));
    expect(await lookHere(shop, at("src/app.ts"), { size: manifest[1]![1], mtime: manifest[1]![2] })).toMatchObject({ state: "yours", here: "removed" });
    write(path.join(shop, "src/new.ts"), "mine\n");
    expect(await lookHere(shop, at("src/new.ts"), undefined)).toMatchObject({ state: "yours", here: "made" });
  });

  it("isn't written through a link, over a folder, or into a folder that's gone", async () => {
    const elsewhere = path.join(mine, "elsewhere");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, path.join(shop, "linked"));
    expect(await lookHere(shop, at("linked/file.ts"), undefined)).toEqual({ state: "not", why: "linked is a link in your folder, and sluis doesn't write through it." });
    symlinkSync(path.join(elsewhere, "target.txt"), path.join(shop, "pointer.txt"));
    expect(await lookHere(shop, at("pointer.txt"), undefined)).toMatchObject({ state: "not", why: "In your folder it's a link, not a file." });
    expect(await lookHere(shop, at("src"), undefined)).toMatchObject({ state: "not", why: "In your folder it's a folder, not a file." });
    expect(await lookHere(shop, at("readme.md/inside.txt"), undefined)).toEqual({ state: "not", why: "readme.md is a file in your folder, and sluis doesn't write through it." });
    expect(await lookHere(path.join(mine, "gone"), at("readme.md"), undefined)).toEqual({ state: "not", why: `The folder ${path.join(mine, "gone")} isn't there any more.` });
  });

  it("follows a link to the folder itself, as the folder I chose", async () => {
    symlinkSync(shop, path.join(mine, "shop-link"));
    expect(await lookHere(path.join(mine, "shop-link"), at("src/new.ts"), undefined)).toMatchObject({ state: "made" });
  });
});

describe("the look before Update originals", () => {
  it("lets only a file that's new or changed in the container go, and says why each other one doesn't", async () => {
    const listed = new Map([
      ["shop/readme.md", "changed"],
      ["shop/src/app.ts", "same"],
      ["shop/src/new.ts", "new"],
      ["shop/.git/config", "changed"],
      ["loose.txt", "new"],
    ] as const);
    const looks = await homeLook(folders, manifest, listed, ["shop/src/new.ts", "shop/readme.md", "shop/src/app.ts", "shop/.git/config", "loose.txt", "shop/gone.txt", "shop/readme.md"]);
    expect(looks).toEqual([
      { path: "loose.txt", state: "not", why: "It isn't in a folder that was copied in, so it has no original. Download it instead." },
      { path: "shop/.git/config", state: "not", why: "It's in a .git, which Update originals never writes." },
      { path: "shop/gone.txt", state: "not", why: "The container doesn't have it now." },
      { path: "shop/readme.md", to: path.join(shop, "readme.md"), state: "replaces" },
      { path: "shop/src/app.ts", state: "not", why: "It's as it went in." },
      { path: "shop/src/new.ts", to: path.join(shop, "src/new.ts"), state: "made" },
    ]);
  });
});

describe("the write", () => {
  const going = (...inside: string[]) => new Map(inside.map((at) => [at, path.join(mine, at)]));
  const yes = async () => undefined;

  it("puts each file in its place whole, makes the folders it needs, and leaves nothing beside it", async () => {
    chmodSync(path.join(shop, "readme.md"), 0o600);
    const writer = homeWriter(going("shop/readme.md", "shop/src/new/deep.ts", "shop/run.sh"), yes, 1_000_000);
    const tar = tarOf({ "shop/readme.md": "# Shop, from the terminal\n", "shop/src/new/deep.ts": "export const deep = 1;\n", "shop/run.sh": "#!/bin/sh\n", "shop/other.txt": "not ticked\n" }, ["shop/run.sh"]);
    // In pieces, as a stream brings it, cut across headers and bytes.
    for (let at = 0; at < tar.length; at += 300) await writer.take(tar.subarray(at, at + 300));
    const result = await writer.finish();
    expect(result.written.map((file) => file.path)).toEqual(["shop/readme.md", "shop/src/new/deep.ts", "shop/run.sh"]);
    expect(result.skipped).toEqual([]);
    expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop, from the terminal\n");
    expect(readFileSync(path.join(shop, "src/new/deep.ts"), "utf8")).toBe("export const deep = 1;\n");
    // What it replaces keeps its mode; a new one gets the container's.
    expect(lstatSync(path.join(shop, "readme.md")).mode & 0o777).toBe(0o600);
    expect(lstatSync(path.join(shop, "run.sh")).mode & 0o777).toBe(0o755);
    expect(lstatSync(path.join(shop, "src/new/deep.ts")).mode & 0o777).toBe(0o644);
    expect(existsSync(path.join(shop, "other.txt"))).toBe(false);
    expect(everything(shop)).toEqual(["readme.md", "run.sh", "src", "src/app.ts", "src/new", "src/new/deep.ts"]);
  });

  it("leaves a file out when what's there changed since I said yes, and says so", async () => {
    const writer = homeWriter(going("shop/readme.md", "shop/src/app.ts"), async (at) => (at === "shop/readme.md" ? "It changed in your folder after you looked. Look again." : undefined), 1_000_000);
    await writer.take(tarOf({ "shop/readme.md": "theirs\n", "shop/src/app.ts": "export const app = 1;\n" }));
    const result = await writer.finish();
    expect(result.written.map((file) => file.path)).toEqual(["shop/src/app.ts"]);
    expect(result.skipped).toEqual([{ path: "shop/readme.md", why: "It changed in your folder after you looked. Look again." }]);
    expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop\n");
  });

  it("says which files the container didn't send, with what it said", async () => {
    const writer = homeWriter(going("shop/readme.md", "shop/missing.txt"), yes, 1_000_000);
    await writer.take(tarOf({ "shop/readme.md": "theirs\n" }));
    const result = await writer.finish("tar: shop/missing.txt: Cannot stat\nmore");
    expect(result.skipped).toEqual([{ path: "shop/missing.txt", why: "The container didn't send it: tar: shop/missing.txt: Cannot stat" }]);
  });

  it("leaves mine as it was when the write is cut short, with nothing beside it", async () => {
    const writer = homeWriter(going("shop/readme.md", "shop/src/app.ts"), yes, 1_000_000);
    const tar = tarOf({ "shop/readme.md": `${"x".repeat(2000)}\n`, "shop/src/app.ts": "theirs\n" });
    // The header and part of the bytes, and then the stream breaks.
    await writer.take(tar.subarray(0, 512 + 1000));
    const result = await writer.abort();
    expect(result.written).toEqual([]);
    expect(result.skipped).toEqual([
      { path: "shop/readme.md", why: "The write was cut short; your file is as it was." },
      { path: "shop/src/app.ts", why: "The write was cut short before it came to this file." },
    ]);
    expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop\n");
    expect(everything(shop)).toEqual(["readme.md", "src", "src/app.ts"]);
  });

  it("refuses more than it takes at once", async () => {
    const writer = homeWriter(going("shop/readme.md"), yes, 10);
    await expect(writer.take(tarOf({ "shop/readme.md": "more than ten bytes\n" }))).rejects.toThrow("Tick fewer files.");
    await writer.abort();
    expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop\n");
  });

  it("says in plain words when it may not write in a folder", async () => {
    if (process.getuid?.() === 0) return;
    chmodSync(path.join(shop, "src"), 0o555);
    try {
      const writer = homeWriter(going("shop/src/new.ts"), yes, 1_000_000);
      await writer.take(tarOf({ "shop/src/new.ts": "theirs\n" }));
      expect((await writer.finish()).skipped).toEqual([{ path: "shop/src/new.ts", why: "sluis may not write there." }]);
    } finally {
      chmodSync(path.join(shop, "src"), 0o755);
    }
  });
});
