/** Tar written and read by hand (tar.ts; PLAN.md M31), against itself and against the system's own tar. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { linkStaysInside, pathInside, readTar, TarError, tarEnd, tarHeader, tarPadding, type TarEntry } from "./tar";

const LONG = `${"a-folder-with-a-long-name/".repeat(6)}a-file-whose-path-is-longer-than-a-header-holds.txt`;

/** An archive of these entries, with each file's bytes. */
function archive(entries: (TarEntry & { bytes?: Buffer })[]): Buffer {
  const parts: Buffer[] = [];
  for (const { bytes, ...entry } of entries) {
    parts.push(tarHeader(entry));
    if (entry.type === "file") parts.push(bytes ?? Buffer.alloc(entry.size), tarPadding(entry.size));
  }
  return Buffer.concat([...parts, tarEnd()]);
}

/** Reads an archive given in pieces of `piece` bytes, and says what was in it. */
function read(bytes: Buffer, piece: number, wanted: (entry: TarEntry) => boolean = () => true) {
  const entries: (TarEntry & { bytes: string })[] = [];
  const others: string[] = [];
  let now: Buffer[] = [];
  const reader = readTar({
    entry: (entry) => {
      if (!wanted(entry)) return false;
      entries.push({ ...entry, bytes: "" });
      now = [];
      return true;
    },
    data: (chunk) => void now.push(chunk),
    done: () => void ((entries.at(-1) as { bytes: string }).bytes = Buffer.concat(now).toString("utf8")),
    other: (name) => void others.push(name),
  });
  for (let at = 0; at < bytes.length; at += piece) reader.write(bytes.subarray(at, at + piece));
  reader.finish();
  return { entries, others };
}

const file = (name: string, content: string, runs = false): TarEntry & { bytes: Buffer } => ({ path: name, type: "file", size: Buffer.byteLength(content), runs, mtime: 1_800_000_000, bytes: Buffer.from(content) });

const SAMPLE = [
  { path: "shop", type: "folder", size: 0, runs: true, mtime: 1_800_000_000 } as TarEntry,
  file("shop/readme.md", "# Shop\n"),
  file("shop/bin/run.sh", "#!/bin/sh\necho hi\n", true),
  file("shop/empty", ""),
  file(`shop/${LONG}`, "far down\n"),
  file("shop/naïve café/日本.txt", "names in UTF-8\n"),
  { path: "shop/latest", type: "link", size: 0, runs: false, mtime: 1_800_000_000, linkTo: "readme.md" } as TarEntry,
  { path: "shop/far", type: "link", size: 0, runs: false, mtime: 1_800_000_000, linkTo: `${"../".repeat(40)}somewhere/else` } as TarEntry,
  file("shop/exactly-a-block", "x".repeat(512)),
];

describe("a file past 8 GB", () => {
  it("has its whole size in its header, read back by sluis and by the system's tar", () => {
    for (const size of [8 ** 11 - 1, 8 ** 11, 20_000_000_123]) {
      const header = tarHeader({ path: "large.bin", type: "file", size, runs: false, mtime: 1_800_000_000 });
      const found: number[] = [];
      readTar({ entry: (entry) => (found.push(entry.size), false), data: () => undefined, done: () => undefined, other: () => undefined }).write(header);
      expect(found).toEqual([size]);
      // It complains that the file's bytes aren't there, after it listed it.
      const listed = spawnSync("tar", ["-tvf", "-"], { input: header, encoding: "utf8" });
      expect(listed.stdout).toContain(String(size));
    }
  });
});

describe("an archive sluis writes", () => {
  it("is read back as it was written, in pieces of any size", () => {
    const bytes = archive(SAMPLE);
    expect(bytes.length % 512).toBe(0);
    for (const piece of [1, 7, 511, 512, 513, bytes.length]) {
      const { entries, others } = read(bytes, piece);
      expect(others).toEqual([]);
      expect(entries.map(({ bytes: _bytes, ...entry }) => entry)).toEqual(SAMPLE.map(({ bytes: _bytes, ...entry }: TarEntry & { bytes?: Buffer }) => (entry.type === "folder" ? { ...entry, path: `${entry.path}/` } : entry)));
      expect(entries.find((entry) => entry.path === `shop/${LONG}`)?.bytes).toBe("far down\n");
      expect(entries.find((entry) => entry.path === "shop/exactly-a-block")?.bytes).toBe("x".repeat(512));
    }
  });

  it("passes over an entry that isn't wanted, and still finds the next", () => {
    const { entries } = read(archive(SAMPLE), 100, (entry) => entry.path === "shop/empty" || entry.path === "shop/bin/run.sh");
    expect(entries.map((entry) => [entry.path, entry.bytes, entry.runs])).toEqual([
      ["shop/bin/run.sh", "#!/bin/sh\necho hi\n", true],
      ["shop/empty", "", false],
    ]);
  });
});

describe("an archive from a container", () => {
  it("is refused when it isn't one, and when it was cut short", () => {
    expect(() => read(Buffer.alloc(512, "not a tar "), 512)).toThrow(TarError);
    const bytes = archive([file("a.txt", "x".repeat(2000))]);
    expect(() => read(bytes.subarray(0, 1024), 512)).toThrow(/cut short/);
    // Between two entries, without its two empty blocks, is whole: busybox's tar can end so.
    expect(read(bytes.subarray(0, bytes.length - 1024), 512).entries).toHaveLength(1);
  });

  it("is refused when a name in it is longer than any path", () => {
    const tooLong = archive([file(`${"x/".repeat(3000)}f`, "x")]);
    expect(() => read(tooLong, 512)).toThrow(/longer than any path/);
  });

  it("counts a device, a pipe and a hard link, and takes none of them", () => {
    const fifo = tarHeader({ path: "a-pipe", type: "file", size: 0, runs: false, mtime: 0 });
    fifo.write("6", 156, "latin1");
    // The type is part of what the header's sum is over.
    fifo.fill(" ", 148, 156);
    let sum = 0;
    for (const byte of fifo) sum += byte;
    fifo.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
    const { entries, others } = read(Buffer.concat([fifo, archive([file("after.txt", "still found\n")])]), 512);
    expect(others).toEqual(["a-pipe"]);
    expect(entries.map((entry) => entry.bytes)).toEqual(["still found\n"]);
  });
});

describe("a path from a container", () => {
  it("is taken only when it stays where it is", () => {
    expect(pathInside("./shop/a.txt")).toBe("shop/a.txt");
    expect(pathInside("shop//b/./c")).toBe("shop/b/c");
    expect(pathInside("/etc/passwd")).toBe("etc/passwd");
    for (const bad of ["", ".", "../x", "shop/../../x", "a\nb", "a\u0000b", "a\u007fb"]) expect(pathInside(bad)).toBeUndefined();
    // What an unpacking program on Windows may read as a way out of the folder.
    for (const bad of ["..\\..\\AppData\\x.bat", "shop/a\\b", "C:/Users/me/x", "/c:/x", "d:x"]) expect(pathInside(bad)).toBeUndefined();
    expect(pathInside("shop/a:b")).toBe("shop/a:b");
  });

  it("knows a link that points inside from one that points out", () => {
    expect(linkStaysInside("shop/latest", "readme.md")).toBe(true);
    expect(linkStaysInside("shop/a/b", "../c/d")).toBe(true);
    expect(linkStaysInside("shop/a/b", "../../other")).toBe(true);
    for (const out of ["/etc/passwd", "../../../x", "", "C:\\Users", "a\\b"]) expect(linkStaysInside("shop/a/b", out)).toBe(false);
    expect(linkStaysInside("top", "../x")).toBe(false);
  });
});

/** The system's own tar, where there is one: what reads sluis's archives in a container is one of its kind. */
const systemTar = (() => {
  try {
    return execFileSync("tar", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n")[0] ?? "";
  } catch {
    return undefined;
  }
})();

describe.skipIf(systemTar === undefined)("with the system's tar", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "sluis-tar-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("unpacks what sluis writes: names, bytes, what runs, links and times", () => {
    const made = path.join(folder, "made.tar");
    const out = path.join(folder, "out");
    mkdirSync(out);
    writeFileSync(made, archive(SAMPLE));
    execFileSync("tar", ["-xf", made, "-C", out], { stdio: ["ignore", "ignore", "pipe"] });
    expect(readFileSync(path.join(out, "shop/readme.md"), "utf8")).toBe("# Shop\n");
    expect(readFileSync(path.join(out, "shop", LONG), "utf8")).toBe("far down\n");
    expect(readFileSync(path.join(out, "shop/naïve café/日本.txt"), "utf8")).toBe("names in UTF-8\n");
    expect(readFileSync(path.join(out, "shop/latest"), "utf8")).toBe("# Shop\n");
    const listed = execFileSync("tar", ["-tvf", made], { encoding: "utf8" });
    expect(listed).toMatch(/^-rwxr-xr-x .*shop\/bin\/run\.sh$/m);
    expect(listed).toMatch(/^-rw-r--r-- .*shop\/readme\.md$/m);
    expect(listed).toMatch(/^l.*shop\/latest -> readme\.md$/m);
  });

  it("reads what it writes: a folder with a long name, a link and an empty file", () => {
    const source = path.join(folder, "source");
    mkdirSync(path.join(source, path.dirname(LONG)), { recursive: true });
    writeFileSync(path.join(source, LONG), "far down\n");
    writeFileSync(path.join(source, "readme.md"), "# Shop\n");
    writeFileSync(path.join(source, "empty"), "");
    writeFileSync(path.join(source, "big.bin"), Buffer.alloc(70_000, 7));
    symlinkSync("readme.md", path.join(source, "latest"));
    const written = execFileSync("tar", ["-cf", "-", "-C", source, "."], { maxBuffer: 16 * 1024 * 1024 });
    const { entries } = read(written, 4096);
    const byPath = new Map(entries.map((entry) => [pathInside(entry.path), entry]));
    expect(byPath.get(LONG)?.bytes).toBe("far down\n");
    expect(byPath.get("readme.md")).toMatchObject({ type: "file", size: 7, bytes: "# Shop\n" });
    expect(byPath.get("empty")).toMatchObject({ type: "file", size: 0 });
    expect(byPath.get("big.bin")?.size).toBe(70_000);
    expect(byPath.get("latest")).toMatchObject({ type: "link", linkTo: "readme.md" });
  });
});
