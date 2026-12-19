/** A folder read for a terminal's copy (folders.ts; PLAN.md M31): what goes in, what's refused, and the archive. */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readTar, type TarEntry } from "@planner/clusters";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copiesArchive, FolderRefusal, namesFor, readFolder, withHome, withoutSignIns, type Manifest } from "./folders";

const top = mkdtempSync(path.join(tmpdir(), "sluis-folders-"));
const shop = path.join(top, "shop");
const put = (inside: string, text: string) => {
  mkdirSync(path.dirname(path.join(shop, inside)), { recursive: true });
  writeFileSync(path.join(shop, inside), text);
};

beforeAll(() => {
  put("readme.md", "# Shop\n");
  put("src/app.ts", "export {};\n");
  put("src/app.test.ts", "// a test\n");
  put(".gitignore", "node_modules/\n*.log\ndist\n!keep.log\n");
  put("node_modules/left/index.js", "out\n");
  put("debug.log", "out\n");
  put("keep.log", "in\n");
  put("dist/bundle.js", "out\n");
  put("src/.gitignore", "*.test.ts\n");
  put("docs/.gitignore", "!*.log\n");
  put("docs/notes.log", "in, by the deeper .gitignore\n");
  put("bin/run.sh", "#!/bin/sh\n");
  chmodSync(path.join(shop, "bin/run.sh"), 0o755);
  put(".git/HEAD", "ref: refs/heads/main\n");
  put(".git/config", '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://ghp_secret123@github.com/me/shop.git\n[http "https://dev.azure.com/"]\n\textraheader = AUTHORIZATION: bearer the-token\n[remote "mirror"]\n\turl = ssh://git@example.com/shop.git\n');
  put(".git/modules/lib/config", '[remote "origin"]\n\turl = https://me:hunter2@example.com/lib.git\n');
  put(".git/objects/ab/cdef", "a git object, which a .gitignore never leaves out\n");
  put(".git/info/exclude", "secret-notes.txt\n");
  put("secret-notes.txt", "left out by .git/info/exclude\n");
  symlinkSync("readme.md", path.join(shop, "latest"));
  symlinkSync("/etc/hosts", path.join(shop, "far-away"));
  mkdirSync(path.join(top, "data", "keys"), { recursive: true });
  mkdirSync(path.join(top, "kube"), { recursive: true });
  writeFileSync(path.join(top, "kube", "config"), "apiVersion: v1\n");
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

const GUARDED = () => [
  { path: path.join(top, "data"), what: "sluis's data folder" },
  { path: path.join(top, "kube", "config"), what: "kubectl's file" },
];

describe("a folder read for a copy", () => {
  it("leaves out what its .gitignore files do, as git does, and keeps its .git and its links", async () => {
    const folder = await readFolder(shop, GUARDED());
    expect(folder.name).toBe("shop");
    const paths = folder.entries.map((entry) => entry.path);
    expect(paths).toContain("shop/readme.md");
    expect(paths).toContain("shop/src/app.ts");
    expect(paths).toContain("shop/keep.log");
    expect(paths).toContain("shop/docs/notes.log");
    expect(paths).toContain("shop/.git/objects/ab/cdef");
    expect(paths).toContain("shop/.gitignore");
    for (const out of ["shop/node_modules", "shop/node_modules/left/index.js", "shop/debug.log", "shop/dist", "shop/src/app.test.ts", "shop/secret-notes.txt"]) expect(paths).not.toContain(out);
    expect(folder.entries.find((entry) => entry.path === "shop/latest")).toMatchObject({ type: "link", linkTo: "readme.md" });
    expect(folder.entries.find((entry) => entry.path === "shop/far-away")).toMatchObject({ type: "link", linkTo: "/etc/hosts" });
    expect(folder.files).toBe(folder.entries.filter((entry) => entry.type === "file").length);
  });

  it("says how many sign-ins its .git holds", async () => {
    expect((await readFolder(shop, GUARDED())).signIns).toEqual({ addresses: 2, headers: 1 });
  });

  it("takes ~ for the home folder, and refuses what isn't a whole path or a folder", async () => {
    expect(withHome("~/repos/shop", "/Users/me")).toBe(path.join("/Users/me", "repos/shop"));
    expect((await readFolder("~/shop", GUARDED(), { home: top })).name).toBe("shop");
    await expect(readFolder("shop", GUARDED())).rejects.toThrow("Give the folder's whole path");
    await expect(readFolder(path.join(shop, "readme.md"), GUARDED())).rejects.toThrow("isn't a folder");
    await expect(readFolder(path.join(top, "nothing-here"), GUARDED())).rejects.toThrow("There's no folder at");
  });

  it("refuses a folder that is, is in, or holds what never goes into a container", async () => {
    await expect(readFolder(path.join(top, "data"), GUARDED())).rejects.toThrow("is in sluis's data folder");
    await expect(readFolder(path.join(top, "data", "keys"), GUARDED())).rejects.toThrow("is in sluis's data folder");
    await expect(readFolder(top, GUARDED())).rejects.toThrow("holds sluis's data folder");
    await expect(readFolder(path.join(top, "kube"), GUARDED())).rejects.toThrow("holds kubectl's file");
    // Through a link to it, too: the folder is where the link leads.
    symlinkSync(path.join(top, "data"), path.join(top, "a-link-to-data"));
    await expect(readFolder(path.join(top, "a-link-to-data"), GUARDED())).rejects.toBeInstanceOf(FolderRefusal);
  });

  it("takes a folder of any size, and refuses one with more files than sluis copies, with no word of git", async () => {
    const big = path.join(top, "large");
    mkdirSync(big);
    writeFileSync(path.join(big, "one.bin"), "");
    // A file with a hole in it: its size is 3 GB, and it takes no room.
    truncateSync(path.join(big, "one.bin"), 3_000_000_000);
    expect(await readFolder(big, GUARDED())).toMatchObject({ files: 1, bytes: 3_000_000_000, leftOut: false });
    expect((await readFolder(shop, GUARDED())).leftOut).toBe(true);
    await expect(readFolder(shop, GUARDED(), { mostEntries: 3 })).rejects.toThrow(`${shop} has more than 3 files and folders, which is more than sluis copies. Pick a folder inside it.`);
  });

  it("names two folders with one name apart", () => {
    expect(namesFor([{ name: "shop" }, { name: "lib" }, { name: "shop" }, { name: "Shop" }])).toEqual(["shop", "lib", "shop-2", "Shop-3"]);
  });
});

describe("a .git/config's sign-ins", () => {
  it("are an address's name or token and an extraheader line, taken out; an ssh user stays", () => {
    const cleaned = withoutSignIns('[remote "origin"]\n\turl = https://ghp_x@github.com/me/a.git\n\tpushurl = https://me:pw@example.com/a\n[url "https://tok@github.com/"]\n\tinsteadOf = https://github.com/\n[http]\n\tExtraHeader = AUTHORIZATION: basic eA==\n[remote "b"]\n\turl = ssh://git:pw@example.com/b\n\turl = ssh://git@example.com/b\n\turl = git@github.com:me/b.git\n\turl = https://github.com/me/a@b\n');
    expect(cleaned.addresses).toBe(4);
    expect(cleaned.headers).toBe(1);
    expect(cleaned.text).not.toMatch(/ghp_x|me:pw|tok@|eA==|git:pw/);
    expect(cleaned.text).toContain("url = https://github.com/me/a.git");
    expect(cleaned.text).toContain('[url "https://github.com/"]');
    expect(cleaned.text).toContain("url = ssh://git@example.com/b");
    expect(cleaned.text).toContain("url = git@github.com:me/b.git");
    expect(cleaned.text).toContain("url = https://github.com/me/a@b");
  });
});

/** What an archive holds: each file's bytes as text, each link's target, each folder. */
async function unpacked(archive: AsyncIterable<Buffer>) {
  const found = new Map<string, TarEntry & { text?: string }>();
  let now: Buffer[] = [];
  let current = "";
  const reader = readTar({
    entry: (entry) => {
      current = entry.path.replace(/\/$/, "");
      found.set(current, entry);
      now = [];
      return true;
    },
    data: (chunk) => void now.push(chunk),
    done: () => {
      const entry = found.get(current);
      if (entry?.type === "file") entry.text = Buffer.concat(now).toString("utf8");
    },
  });
  for await (const piece of archive) reader.write(piece);
  reader.finish();
  return found;
}

describe("the copies' archive", () => {
  it("carries each folder under its name, with what runs and its links, and lists what went in", async () => {
    const folder = await readFolder(shop, GUARDED());
    const manifest: Manifest = [];
    const found = await unpacked(copiesArchive([{ folder, name: "shop-2", withSignIns: false }], manifest));
    expect(found.get("shop-2")?.type).toBe("folder");
    expect(found.get("shop-2/readme.md")?.text).toBe("# Shop\n");
    expect(found.get("shop-2/bin/run.sh")?.runs).toBe(true);
    expect(found.get("shop-2/readme.md")?.runs).toBe(false);
    expect(found.get("shop-2/latest")).toMatchObject({ type: "link", linkTo: "readme.md" });
    expect(found.has("shop-2/debug.log")).toBe(false);
    expect(manifest.map(([at]) => at)).toContain("shop-2/src/app.ts");
    expect(manifest.find(([at]) => at === "shop-2/readme.md")?.[1]).toBe(7);
    // Without what's in a .git, which the Files list leaves out too; with each file's checksum's start.
    expect(manifest).toHaveLength(folder.entries.filter((entry) => entry.type === "file" && !entry.path.includes("/.git/")).length);
    expect(manifest.find(([at]) => at === "shop-2/readme.md")?.[3]).toMatch(/^[0-9a-f]{16}$/);
  });

  it("takes the sign-ins out of a .git/config, unless I said they go in", async () => {
    const folder = await readFolder(shop, GUARDED());
    const without = await unpacked(copiesArchive([{ folder, name: "shop", withSignIns: false }], []));
    expect(without.get("shop/.git/config")?.text).not.toMatch(/ghp_secret123|the-token/);
    expect(without.get("shop/.git/config")?.text).toContain("url = https://github.com/me/shop.git");
    expect(without.get("shop/.git/modules/lib/config")?.text).not.toContain("hunter2");
    const withThem = await unpacked(copiesArchive([{ folder, name: "shop", withSignIns: true }], []));
    expect(withThem.get("shop/.git/config")?.text).toBe(readFileSync(path.join(shop, ".git/config"), "utf8"));
  });

  it("leaves out a .git/config too big to take the sign-ins out of, unless I said they go in", async () => {
    const big = path.join(top, "big");
    mkdirSync(path.join(big, ".git"), { recursive: true });
    writeFileSync(path.join(big, "readme.md"), "# Big\n");
    const config = `[remote "origin"]\n\turl = https://ghp_secret123@github.com/me/big.git\n${"# padding\n".repeat(120_000)}`;
    writeFileSync(path.join(big, ".git", "config"), config);
    const folder = await readFolder(big, GUARDED());
    const without = await unpacked(copiesArchive([{ folder, name: "big", withSignIns: false }], []));
    expect(without.has("big/.git/config")).toBe(false);
    expect(without.get("big/readme.md")?.text).toBe("# Big\n");
    const withThem = await unpacked(copiesArchive([{ folder, name: "big", withSignIns: true }], []));
    expect(withThem.get("big/.git/config")?.text).toBe(config);
  });

  it("is held to a limit again as it's written, when there is one", async () => {
    const folder = await readFolder(shop, GUARDED());
    await expect(unpacked(copiesArchive([{ folder, name: "shop", withSignIns: false }], [], 20))).rejects.toThrow("grew past");
  });
});
