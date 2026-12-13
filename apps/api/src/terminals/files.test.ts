/** A terminal's files on their way home (files.ts; PLAN.md M31): their marks, and the archive sluis writes again. */
import { readTar, tarEnd, tarHeader, tarPadding, type TarEntry } from "@planner/clusters";
import { describe, expect, it } from "vitest";
import { LEFT_OUT_NOTE, marksOf, rewriter, settle } from "./files";
import type { Manifest } from "./folders";

const MANIFEST: Manifest = [
  ["shop/readme.md", 7, 100, "aaaaaaaaaaaaaaaa"],
  ["shop/touched.md", 5, 100, "bbbbbbbbbbbbbbbb"],
  ["shop/rewritten.md", 5, 100, "cccccccccccccccc"],
  ["shop/grown.md", 5, 100, "dddddddddddddddd"],
  ["shop/gone.md", 5, 100, "eeeeeeeeeeeeeeee"],
];

describe("a terminal's files, marked", () => {
  it("as new, changed or as they went in, with what's gone, and the ones only a checksum can tell", () => {
    const listed = [
      { path: "shop/readme.md", size: 7, mtime: 100 },
      { path: "shop/touched.md", size: 5, mtime: 200 },
      { path: "shop/rewritten.md", size: 5, mtime: 200 },
      { path: "shop/grown.md", size: 9, mtime: 100 },
      { path: "shop/new.md", size: 3, mtime: 300 },
    ];
    const { files, removed, check } = marksOf(MANIFEST, listed, false);
    expect(files.map((file) => [file.path, file.mark])).toEqual([
      ["shop/readme.md", "same"],
      ["shop/touched.md", "changed"],
      ["shop/rewritten.md", "changed"],
      ["shop/grown.md", "changed"],
      ["shop/new.md", "new"],
    ]);
    expect(removed).toEqual(["shop/gone.md"]);
    expect(check).toEqual(["shop/touched.md", "shop/rewritten.md"]);
    const sums = new Map([
      ["shop/touched.md", `bbbbbbbbbbbbbbbb${"0".repeat(48)}`],
      ["shop/rewritten.md", "f".repeat(64)],
    ]);
    expect(settle(files, MANIFEST, sums).map((file) => [file.path, file.mark])).toEqual([
      ["shop/readme.md", "same"],
      ["shop/touched.md", "same"],
      ["shop/rewritten.md", "changed"],
      ["shop/grown.md", "changed"],
      ["shop/new.md", "new"],
    ]);
    // A list cut short says nothing is gone.
    expect(marksOf(MANIFEST, listed, true).removed).toEqual([]);
  });
});

/** An archive as a container's tar might write it, names and all. */
function containerArchive(entries: (TarEntry & { bytes?: string })[]): Buffer {
  const parts: Buffer[] = [];
  for (const { bytes, ...entry } of entries) {
    parts.push(tarHeader(entry));
    if (entry.type === "file") parts.push(Buffer.from(bytes ?? ""), tarPadding(entry.size));
  }
  return Buffer.concat([...parts, tarEnd()]);
}

async function rewritten(archive: Buffer, said?: string, limit?: number) {
  const out: Buffer[] = [];
  const write = rewriter(async (piece) => void out.push(piece), limit);
  for (let at = 0; at < archive.length; at += 700) await write.take(archive.subarray(at, at + 700));
  await write.finish(said);
  const found = new Map<string, TarEntry & { text: string }>();
  let current = "";
  const reader = readTar({
    entry: (entry) => {
      current = entry.path;
      found.set(entry.path, { ...entry, text: "" });
      return true;
    },
    data: (chunk) => void ((found.get(current) as { text: string }).text += chunk.toString()),
    done: () => undefined,
  });
  reader.write(Buffer.concat(out));
  reader.finish();
  return found;
}

const file = (path: string, text: string): TarEntry & { bytes: string } => ({ path, type: "file", size: Buffer.byteLength(text), runs: false, mtime: 1, bytes: text });

describe("an archive from a container, written again", () => {
  it("keeps files, folders and links that stay inside, under names without ./", async () => {
    const found = await rewritten(
      containerArchive([
        { path: "./", type: "folder", size: 0, runs: true, mtime: 1 },
        { path: "./shop/", type: "folder", size: 0, runs: true, mtime: 1 },
        file("./shop/readme.md", "# Shop\n"),
        { ...file("./shop/run.sh", "#!/bin/sh\n"), runs: true },
        { path: "./shop/latest", type: "link", size: 0, runs: false, mtime: 1, linkTo: "readme.md" },
        file(`./shop/${"long-name/".repeat(20)}end.txt`, "far\n"),
      ]),
    );
    expect([...found.keys()]).toEqual(["shop/", "shop/readme.md", "shop/run.sh", "shop/latest", `shop/${"long-name/".repeat(20)}end.txt`]);
    expect(found.get("shop/readme.md")?.text).toBe("# Shop\n");
    expect(found.get("shop/run.sh")?.runs).toBe(true);
    expect(found.get("shop/latest")?.linkTo).toBe("readme.md");
    expect(found.has(LEFT_OUT_NOTE)).toBe(false);
  });

  it("leaves out a name that climbs out, a link that points out, and its own note's name, and says so in the note", async () => {
    const found = await rewritten(
      containerArchive([
        file("../../.ssh/authorized_keys", "made up\n"),
        file("./shop/ok.txt", "fine\n"),
        { path: "./shop/passwords", type: "link", size: 0, runs: false, mtime: 1, linkTo: "/etc/shadow" },
        { path: "./shop/up", type: "link", size: 0, runs: false, mtime: 1, linkTo: "../../../home" },
        file(`./${LEFT_OUT_NOTE}`, "the container's own\n"),
      ]),
      "tar: ./shop/gone.md: Cannot stat: No such file or directory",
    );
    expect([...found.keys()]).toEqual(["shop/ok.txt", LEFT_OUT_NOTE]);
    const note = found.get(LEFT_OUT_NOTE)?.text ?? "";
    expect(note).toContain('"../../.ssh/authorized_keys": a name that climbs out of its folder');
    expect(note).toContain('shop/passwords: a link to "/etc/shadow", which is outside');
    expect(note).toContain('shop/up: a link to "../../../home"');
    expect(note).toContain(`${LEFT_OUT_NOTE}: the container's own file of this name`);
    expect(note).toContain("The container's tar said: tar: ./shop/gone.md: Cannot stat");
  });

  it("stops at the limit", async () => {
    await expect(rewritten(containerArchive([file("./a.bin", "x".repeat(5000))]), undefined, 1000)).rejects.toThrow("more than a download takes");
  });
});
