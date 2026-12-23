import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { turns, writeWhole } from "./followed-file";

// The stores' own tests follow a file, write it through a link and keep its schema (store.test.ts,
// variables-store.test.ts). Here: what they can't show as root, and the order of the turns.
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "sluis-followed-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe("a file written whole", () => {
  it("leaves the file as it was and nothing beside it when it can't be written, and throws what kept it", async () => {
    // A folder in the file's place: nothing can be renamed onto it.
    const file = path.join(folder, "settings.jsonc");
    await mkdir(file);
    await expect(writeWhole(file, "{}")).rejects.toThrow();
    expect(await readdir(folder)).toEqual(["settings.jsonc"]);
  });

  it("replaces the text", async () => {
    const file = path.join(folder, "settings.jsonc");
    await writeFile(file, "{ }");
    await writeWhole(file, '{ "a": 1 }');
    expect([await readFile(file, "utf8"), await readdir(folder)]).toEqual(['{ "a": 1 }', ["settings.jsonc"]]);
  });
});

describe("turns", () => {
  it("run one after another in the order asked, and one that fails doesn't stop the next", async () => {
    const inTurn = turns();
    const done: string[] = [];
    const slow = inTurn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done.push("slow");
    });
    const failing = inTurn(() => Promise.reject(new Error("no")));
    const quick = inTurn(async () => done.push("quick"));
    await expect(failing).rejects.toThrow("no");
    await Promise.all([slow, quick]);
    expect(done).toEqual(["slow", "quick"]);
  });
});
