/** The skills folder (store.ts, file.ts) on a real one: what's found, what a name and a path can't reach, and what a change writes. */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSkillsStore, type SkillsStore } from "./store";

let data: string;
let folder: string;
let store: SkillsStore;

beforeEach(async () => {
  data = await mkdtemp(path.join(tmpdir(), "sluis-skills-"));
  folder = path.join(data, "skills");
  store = openSkillsStore(folder);
});
afterEach(() => rm(data, { recursive: true, force: true }));

const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(folder, file)), { recursive: true });
  await writeFile(path.join(folder, file), text);
};
const WEB = "---\nname: web-pages\ndescription: Reading a web page. Use it for any question a page answers.\nlicense: MIT\n---\n\n1. Open the page.\n2. Search it for the words you need.\n";

describe("what's in the folder", () => {
  it("is nothing while there's no folder", async () => {
    expect(await store.list()).toEqual([]);
    expect(await store.read("web-pages")).toEqual({ problem: "There's no skill web-pages." });
  });

  it("is each skill with its description and its other files, by name", async () => {
    await put("web-pages/SKILL.md", WEB);
    await put("web-pages/references/sites.md", "Sites");
    await put("web-pages/.git/config", "hidden");
    await put("a-first/SKILL.md", "---\nname: other\ndescription: First.\n---\nDo it.");
    const [first, web] = await store.list();
    expect(first).toMatchObject({ name: "a-first", note: "Its SKILL.md calls it other. sluis goes by its folder's name." });
    expect(web).toMatchObject({ name: "web-pages", description: "Reading a web page. Use it for any question a page answers.", files: ["references/sites.md"] });
    expect(web?.problem).toBeUndefined();
  });

  it("says what's wrong with one that can't be used", async () => {
    await put("no-top/SKILL.md", "Just text.");
    await put("no-description/SKILL.md", "---\nname: no-description\n---\nText.");
    await put("no-body/SKILL.md", "---\ndescription: Something.\n---\n");
    await put("Bad Name/SKILL.md", WEB);
    await put("learn/SKILL.md", WEB);
    await mkdir(path.join(folder, "empty"));
    const problems = Object.fromEntries((await store.list()).map((skill) => [skill.name, skill.problem]));
    expect(problems["no-top"]).toContain("two lines of ---");
    expect(problems["no-description"]).toContain("no description");
    expect(problems["no-body"]).toContain("no instructions");
    expect(problems["Bad Name"]).toContain("small letters");
    expect(problems.learn).toContain("sluis does itself");
    expect(problems.empty).toBe("There's no SKILL.md in it.");
  });

  it("reads a description with a colon in it and no quotes, as many files have", async () => {
    await put("web-pages/SKILL.md", "---\nname: web-pages\ndescription: Web pages: how to read one\n---\nRead it.");
    expect((await store.list())[0]).toMatchObject({ description: "Web pages: how to read one" });
  });
});

describe("reading", () => {
  it("gives the instructions without the top, and another file by its path", async () => {
    await put("web-pages/SKILL.md", WEB);
    await put("web-pages/references/sites.md", "Sites");
    expect(await store.read("web-pages")).toEqual({ text: "1. Open the page.\n2. Search it for the words you need." });
    expect(await store.read("web-pages", "references/sites.md")).toEqual({ text: "Sites" });
    expect(await store.read("web-pages", "references/none.md")).toEqual({ problem: "The skill web-pages has no file references/none.md." });
    expect(await store.read("web-pages", "references")).toEqual({ problem: "The skill web-pages has no file references." });
  });

  it("never leaves the skill: not by a path, a link, or another skill's folder", async () => {
    await put("web-pages/SKILL.md", WEB);
    await put("other/SKILL.md", WEB);
    await writeFile(path.join(data, "write.key"), "the key");
    await symlink(path.join(data, "write.key"), path.join(folder, "web-pages", "key.md"));
    await symlink(data, path.join(folder, "web-pages", "up"));
    for (const file of ["../../write.key", path.join(data, "write.key"), "key.md", "up/write.key", "../other/SKILL.md", "..", ""]) {
      expect(await store.read("web-pages", file)).toHaveProperty("problem");
    }
    for (const name of ["..", ".", "../skills/web-pages", "web-pages/..", ""]) expect(await store.read(name)).toHaveProperty("problem");
    expect((await store.list()).find((skill) => skill.name === "web-pages")?.files).toEqual([]);
  });

  it("reads nothing that's hidden: not by its path, and not through a link to it", async () => {
    await put("web-pages/SKILL.md", WEB);
    await put("web-pages/.git/config", "url = https://token@example.com/skills.git");
    await put("web-pages/.env", "KEY=1");
    await put("web-pages/references/.notes", "mine");
    await symlink(path.join(folder, "web-pages", ".git", "config"), path.join(folder, "web-pages", "config.md"));
    for (const file of [".git/config", "./.git/config", ".env", "references/.notes", "references/../.env", "config.md"]) {
      expect(await store.read("web-pages", file), file).toEqual({ problem: `The skill web-pages has no file ${file}.` });
    }
    expect(await store.read("web-pages", "./SKILL.md")).toHaveProperty("text");
  });

  it("refuses a skill that's a link to somewhere else, to read and to change", async () => {
    const outside = path.join(data, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "SKILL.md"), WEB);
    await mkdir(folder);
    await symlink(outside, path.join(folder, "linked"));
    expect((await store.list())[0]?.problem).toContain("link to somewhere outside");
    expect(await store.read("linked")).toHaveProperty("problem");
    await expect(store.change("linked", () => ({ next: { description: "x", body: "y" }, done: () => 1 }))).rejects.toThrow("can't be changed");
    expect(await readFile(path.join(outside, "SKILL.md"), "utf8")).toBe(WEB);
  });

  it("refuses what isn't text", async () => {
    await put("web-pages/SKILL.md", WEB);
    await writeFile(path.join(folder, "web-pages", "logo.png"), Buffer.from([0x89, 0x50, 0xff, 0xfe]));
    expect(await store.read("web-pages", "logo.png")).toEqual({ problem: "logo.png of the skill web-pages can't be read: it isn't text." });
  });
});

describe("changing", () => {
  it("writes a new skill that reads back as it was, whatever its description holds", async () => {
    const words = { description: 'Titles: "short", and what they\'re for #1', body: "Do it.\n\n---\n\nThen that." };
    expect(await store.change("titles", (current) => ({ next: words, done: () => current }))).toBeNull();
    expect(await store.change("titles", (current) => ({ done: () => current }))).toEqual(words);
    expect((await store.list())[0]).toMatchObject({ name: "titles", description: words.description });
  });

  it("keeps the rest of the file's top", async () => {
    await put("web-pages/SKILL.md", WEB);
    await store.change("web-pages", (current) => ({ next: { ...current!, description: "Pages." }, done: () => undefined }));
    expect(await readFile(path.join(folder, "web-pages", "SKILL.md"), "utf8")).toBe("---\nname: web-pages\ndescription: Pages.\nlicense: MIT\n---\n\n1. Open the page.\n2. Search it for the words you need.\n");
  });

  it("writes nothing over a file it can't read", async () => {
    await put("web-pages/SKILL.md", "mine, half written");
    await expect(store.change("web-pages", () => ({ next: { description: "x", body: "y" }, done: () => 1 }))).rejects.toThrow("can't be changed");
    expect(await readFile(path.join(folder, "web-pages", "SKILL.md"), "utf8")).toBe("mine, half written");
  });

  it("makes one change at a time", async () => {
    await store.change("count", () => ({ next: { description: "Count.", body: "0" }, done: () => undefined }));
    await Promise.all(Array.from({ length: 10 }, () => store.change("count", async (current) => ({ next: { description: "Count.", body: String(Number(current!.body) + 1) }, done: () => undefined }))));
    expect(await store.read("count")).toEqual({ text: "10" });
  });

  it("removes a skill, and a link without what it names", async () => {
    await put("web-pages/SKILL.md", WEB);
    await symlink(data, path.join(folder, "up"));
    await writeFile(path.join(data, "write.key"), "the key");
    expect(await store.remove("web-pages")).toBe(true);
    expect(await store.remove("web-pages")).toBe(false);
    expect(await store.remove("up")).toBe(true);
    expect(await store.remove("..")).toBe(false);
    expect(await readFile(path.join(data, "write.key"), "utf8")).toBe("the key");
  });
});
