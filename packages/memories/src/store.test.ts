/**
 * The memories' store (store.ts; PLAN.md M30, "Where they're kept"), on a folder of its own per
 * test: what it reads, what it keeps in use while the file has a mistake, what it writes and
 * refuses to write, and the one in memory beside it.
 */
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { FIELD_AGENTS, MEMORIES_FILE, MEMORIES_SCHEMA_FILE, memoriesJsonSchema, NEW_MEMORIES_FILE, NO_MEMORIES, withFieldMemory, withKnowledge, type StoredFieldMemory, type StoredMemories, type StoredMemoryEntry } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readMemoriesText } from "./file";
import { MemoriesFileError, memoriesInMemory, openMemoriesStore, readFieldAgent, readKnowledge, removeFieldMemory, saveFieldMemory, saveKnowledge, type MemoriesState, type MemoriesStore, type MemoriesStoreOptions } from "./index";

let folder: string;
const stores: MemoriesStore[] = [];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "sluis-memories-"));
});

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await rm(folder, { recursive: true, force: true });
});

/** A store on the test's folder that reads when it's told to, so nothing waits on a watch. */
async function open(options: Partial<MemoriesStoreOptions> = {}): Promise<MemoriesStore> {
  const store = await openMemoriesStore({ folder, watch: false, ...options });
  stores.push(store);
  return store;
}

const fileText = () => readFile(path.join(folder, MEMORIES_FILE), "utf8");
const save = (text: string) => writeFile(path.join(folder, MEMORIES_FILE), text);
const refusal = (work: Promise<unknown>) => work.then(() => "not refused", (error: unknown) => (error instanceof MemoriesFileError ? error.message : `not a refusal: ${String(error)}`));

const mine = (text: string): StoredMemoryEntry => ({ text, by: "me", at: null });
const field = (name: StoredFieldMemory["field"], rest: Partial<Omit<StoredFieldMemory, "field">> = {}): StoredFieldMemory => ({ field: name, task: null, on: true, mayAsk: false, follows: null, entries: null, ...rest });
const knowing = (...texts: string[]): StoredMemories => ({ knowledge: { entries: texts.map(mine) }, fields: {} });
/** A change that makes the agent know these sentences and no others, and answers with nothing. */
const know = (store: MemoriesStore, ...texts: string[]) => store.update((stored) => ({ next: withKnowledge(stored, texts.length === 0 ? null : { entries: texts.map(mine) }), done: () => undefined }));
const setField = (store: MemoriesStore, stored: StoredFieldMemory) => store.update((memories) => ({ next: withFieldMemory(memories, stored.field, stored), done: () => undefined }));

function heard(store: MemoriesStore): () => number {
  let times = 0;
  store.onChange(() => void (times += 1));
  return () => times;
}

/** A new file with these sentences as what the agent knows: the text a first change must give, to the letter. */
const newFileKnowing = (...texts: string[]) => NEW_MEMORIES_FILE.replace('"knows": []', `"knows": [\n${texts.map((text) => `      ${JSON.stringify(text)}`).join(",\n")}\n    ]`);

const TWO = `{
  // What it should know.
  "knowledge": {
    "knows": [
      "A.", // first
      "B."
    ]
  },
  "fields": {
    "title": {
      "keepsInMind": ["Titles are in Dutch."]
    }
  }
}
`;
const TWO_READ: StoredMemories = { knowledge: { entries: [mine("A."), mine("B.")] }, fields: { title: field("title", { entries: [mine("Titles are in Dutch.")] }) } };

describe("opening", () => {
  it("has every memory as sluis comes with it while there's no file, and makes none", async () => {
    const store = await open();
    expect(store.file).toBe(path.join(folder, MEMORIES_FILE));
    const state: MemoriesState = store.state();
    expect(state).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
    expect(await store.read()).toEqual(NO_MEMORIES);
    expect(await readdir(folder)).toEqual([MEMORIES_SCHEMA_FILE]);
  });

  it("makes the data folder when it isn't there yet", async () => {
    const deeper = path.join(folder, "not", "yet");
    const store = await openMemoriesStore({ folder: deeper, watch: false });
    stores.push(store);
    expect(await readdir(deeper)).toEqual([MEMORIES_SCHEMA_FILE]);
  });

  it("reads the file that's there", async () => {
    await save(TWO);
    const store = await open();
    expect(store.state()).toEqual({ memories: TWO_READ, problems: [], exists: true });
    expect(await store.read()).toEqual(TWO_READ);
  });

  it("reads a file that starts with a byte order mark", async () => {
    await save(`${String.fromCharCode(0xfeff)}${TWO}`);
    expect((await open()).state()).toEqual({ memories: TWO_READ, problems: [], exists: true });
  });

  it("writes the file's schema beside it, to me alone, and again only when it differs", async () => {
    const schemaFile = path.join(folder, MEMORIES_SCHEMA_FILE);
    (await open()).close();
    const schema = `${JSON.stringify(memoriesJsonSchema(), null, 2)}\n`;
    expect(await readFile(schemaFile, "utf8")).toBe(schema);
    if (process.platform !== "win32") expect((await stat(schemaFile)).mode & 0o777).toBe(0o600);

    const { mtimeMs } = await stat(schemaFile);
    (await open()).close();
    expect((await stat(schemaFile)).mtimeMs).toBe(mtimeMs);
    await writeFile(schemaFile, "{}\n");
    await open();
    expect(await readFile(schemaFile, "utf8")).toBe(schema);
  });

  it("puts the fields in their own order, however the file has them", async () => {
    await save('{ "fields": { "priority": { "task": "Pick one." }, "title": { "on": false } } }');
    expect(Object.keys((await open()).state().memories.fields)).toEqual(["title", "priority"]);
  });
});

describe("a change", () => {
  it("makes the file at the first one, with the comments a new file starts with", async () => {
    const store = await open();
    const times = heard(store);
    await know(store, "Sprints run two weeks.");
    expect(await fileText()).toBe(newFileKnowing("Sprints run two weeks."));
    expect(store.state()).toEqual({ memories: knowing("Sprints run two weeks."), problems: [], exists: true });
    expect(times()).toBe(1);
    if (process.platform !== "win32") expect((await stat(store.file)).mode & 0o777).toBe(0o600);
    expect((await readdir(folder)).sort()).toEqual([MEMORIES_FILE, MEMORIES_SCHEMA_FILE]);
  });

  it("writes only the lines it's about into a file of mine", async () => {
    await save(TWO);
    const store = await open();
    await know(store, "A.", "B.", "C.");
    expect(await fileText()).toBe(TWO.replace('      "B."\n', '      "B.",\n      "C."\n'));
    await setField(store, field("title", { on: false, entries: [mine("Titles are in Dutch.")] }));
    expect(await fileText()).toBe(TWO.replace('      "B."\n', '      "B.",\n      "C."\n').replace('    "title": {\n', '    "title": {\n      "on": false,\n'));
    expect(store.state().memories).toEqual({ knowledge: { entries: ["A.", "B.", "C."].map(mine) }, fields: { title: field("title", { on: false, entries: [mine("Titles are in Dutch.")] }) } });
  });

  it("gives the work the memories as the file has them now, also after an edit nobody told it of", async () => {
    await save(TWO);
    const store = await open();
    await save(TWO.replace('"B."', '"B, by hand."'));
    const seen = await store.update((stored) => ({ done: () => stored.knowledge?.entries.map((entry) => entry.text) }));
    expect(seen).toEqual(["A.", "B, by hand."]);
  });

  it("runs what's done after it once the file is written, and answers with its answer", async () => {
    const store = await open();
    const order: string[] = [];
    store.onChange(() => order.push(`told: ${store.state().memories.knowledge?.entries.length ?? 0}`));
    const answer = await store.update(async (stored) => {
      order.push("work");
      await Promise.resolve();
      return {
        next: withKnowledge(stored, { entries: [mine("A.")] }),
        done: async () => {
          order.push(`done: ${(await fileText()).includes('"A."') ? "written" : "not written"}`);
          return { kept: store.state().memories.knowledge?.entries.length };
        },
      };
    });
    expect(answer).toEqual({ kept: 1 });
    expect(order).toEqual(["work", "told: 1", "done: written"]);
  });

  it("writes nothing, and makes no file, when nothing is to change", async () => {
    const store = await open();
    const times = heard(store);
    expect(await store.update(() => ({ done: () => "nothing asked" }))).toBe("nothing asked");
    expect(await store.update((stored) => ({ next: stored, done: () => "the same" }))).toBe("the same");
    // On with nothing known, and a field as sluis comes with it, are nothing to keep.
    expect(await store.update(() => ({ next: { knowledge: { entries: [] }, fields: { title: field("title") } }, done: () => "as it comes" }))).toBe("as it comes");
    expect(await readdir(folder)).toEqual([MEMORIES_SCHEMA_FILE]);
    expect([store.state().exists, times()]).toEqual([false, 0]);

    await save(TWO);
    await store.reload();
    const { mtimeMs } = await stat(store.file);
    await store.update((stored) => ({ next: structuredClone(stored), done: () => undefined }));
    expect((await stat(store.file)).mtimeMs).toBe(mtimeMs);
    expect(times()).toBe(1);
  });

  it("writes nothing when the work fails, and passes its failure on", async () => {
    const store = await open();
    await expect(store.update(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await expect(
      store.update(() => {
        throw new TypeError("nor this");
      }),
    ).rejects.toThrow(TypeError);
    expect(await readdir(folder)).toEqual([MEMORIES_SCHEMA_FILE]);
    // And the next one goes through.
    await know(store, "A.");
    expect(store.state().memories).toEqual(knowing("A."));
  });

  it("passes on what fails after the write, with the write kept", async () => {
    const store = await open();
    await expect(
      store.update((stored) => ({
        next: withKnowledge(stored, { entries: [mine("A.")] }),
        done: () => {
          throw new Error("afterwards");
        },
      })),
    ).rejects.toThrow("afterwards");
    expect(await fileText()).toBe(newFileKnowing("A."));
  });

  it("takes them one at a time, so two at once keep each other's sentence", async () => {
    const store = await open();
    const add = (text: string) => store.update((stored) => ({ next: withKnowledge(stored, { entries: [...(stored.knowledge?.entries ?? []), mine(text)] }), done: () => text }));
    expect(await Promise.all([add("A."), add("B."), add("C.")])).toEqual(["A.", "B.", "C."]);
    expect(await fileText()).toBe(newFileKnowing("A.", "B.", "C."));
  });

  it("goes back to a file as it was made when the last memory goes", async () => {
    const store = await open();
    await know(store, "A.");
    await setField(store, field("priority", { task: "Pick one." }));
    await know(store);
    await store.update((stored) => ({ next: withFieldMemory(stored, "priority", null), done: () => undefined }));
    expect(await fileText()).toBe(NEW_MEMORIES_FILE);
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: true });
  });

  it("writes through a link to where the file really is, and leaves the link", async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), "sluis-memories-elsewhere-"));
    try {
      const real = path.join(elsewhere, "my-memories.jsonc");
      await writeFile(real, TWO);
      await symlink(real, path.join(folder, MEMORIES_FILE));
      const store = await open();
      await know(store, "A.");
      expect(await readFile(real, "utf8")).toBe(TWO.replace('      "A.", // first\n      "B."\n', '      "A." // first\n'));
      expect((await lstat(store.file)).isSymbolicLink()).toBe(true);
      expect(await readdir(elsewhere)).toEqual(["my-memories.jsonc"]);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("leaves who may read the file as I set it", async () => {
    await save(TWO);
    await chmod(path.join(folder, MEMORIES_FILE), 0o640);
    const store = await open();
    await know(store, "A.");
    expect((await stat(store.file)).mode & 0o777).toBe(0o640);
  });

  // A folder I may not write in can't be made on Windows this way, and stops nobody who runs as root.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says so when the file can't be written, and keeps what it had", async () => {
    await save(TWO);
    const store = await open();
    let ran = false;
    await chmod(folder, 0o500);
    try {
      const change = store.update((stored) => ({ next: withKnowledge(stored, null), done: () => void (ran = true) }));
      expect(await refusal(change)).toMatch(/^memories\.jsonc couldn't be written: .+ Nothing was saved\.$/);
    } finally {
      await chmod(folder, 0o700);
    }
    expect(ran).toBe(false);
    expect(await fileText()).toBe(TWO);
    expect(store.state().memories).toEqual(TWO_READ);
    expect((await readdir(folder)).sort()).toEqual([MEMORIES_FILE, MEMORIES_SCHEMA_FILE]);
  });
});

describe("what the file wouldn't read", () => {
  it("is never written: a sentence that's too long, and a field without a task", async () => {
    const store = await open();
    let ran = false;
    const long = store.update((stored) => ({ next: withKnowledge(stored, { entries: [mine("A."), mine("x".repeat(301))] }), done: () => void (ran = true) }));
    expect(await refusal(long)).toBe("memories.jsonc can't keep that: knowledge.knows[2] is 301 characters, and one sentence is at most 300. Say it shorter. Nothing was saved.");
    expect(await refusal(setField(store, field("priority", { entries: [mine("Urgent is rare.")] })))).toMatch(/^memories\.jsonc can't keep that: fields\.priority needs a "task": .+ Nothing was saved\.$/);
    expect(ran).toBe(false);
    expect(await readdir(folder)).toEqual([MEMORIES_SCHEMA_FILE]);
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
  });

  it("nor is anything that reads like a token, and the refusal doesn't repeat it", async () => {
    await save(TWO);
    const store = await open();
    // Made up here, of the kind no sentence has: long, letters and digits.
    const made = "a1B2".repeat(10);
    const said = await refusal(know(store, "A.", `Sign in with ${made} when asked.`));
    expect(said).toMatch(/^memories\.jsonc can't keep that: knowledge\.knows\[2\] reads like a token or a key\. .+ Nothing was saved\.$/);
    expect(said).not.toContain(made);
    expect(await fileText()).toBe(TWO);
  });

  it("is kept the way the file reads it: a task that's sluis's own is the task sluis comes with", async () => {
    const store = await open();
    await setField(store, field("title", { task: FIELD_AGENTS.title.task, on: false }));
    expect(store.state().memories.fields.title).toEqual(field("title", { on: false }));
    expect(await fileText()).toBe(NEW_MEMORIES_FILE.replace('"fields": {}', '"fields": {\n    "title": {\n      "on": false\n    }\n  }'));
  });
});

describe("the file, changed by hand", () => {
  it("is read again when told to, and whoever listens hears it once", async () => {
    await save(TWO);
    const store = await open();
    const times = heard(store);
    await save(TWO.replace('"B."', '"B, by hand."'));
    expect(store.state().memories).toEqual(TWO_READ);
    await store.reload();
    expect(store.state().memories.knowledge?.entries).toEqual([mine("A."), mine("B, by hand.")]);
    expect(times()).toBe(1);
    await store.reload();
    expect(times()).toBe(1);
  });

  it("tells nobody of a save that changes no memory", async () => {
    await save(TWO);
    const store = await open();
    const times = heard(store);
    await save(TWO.replace("// first", "// the first of two").replace('"keepsInMind": ["Titles are in Dutch."]', '"keepsInMind": [\n        "Titles are in Dutch."\n      ],\n      "on": true'));
    await store.reload();
    expect(times()).toBe(0);
    expect(store.state()).toEqual({ memories: TWO_READ, problems: [], exists: true });
  });

  it("stops being told when asked to", async () => {
    await save(TWO);
    const store = await open();
    let times = 0;
    const stop = store.onChange(() => void (times += 1));
    stop();
    await know(store, "A.");
    expect(times).toBe(0);
  });

  it("goes on when one that listens fails, and says so to who opened it", async () => {
    const warn = vi.fn();
    const store = await open({ warn });
    store.onChange(() => {
      throw new Error("the page is gone");
    });
    const times = heard(store);
    await know(store, "A.");
    expect(times()).toBe(1);
    expect(warn).toHaveBeenCalledWith("Something that follows the memories failed after a change of them: the page is gone");
  });

  it("is seen by itself while the store watches, whether an editor writes in place or through a new file", async () => {
    await save(TWO);
    const store = await open({ watch: true });
    const times = heard(store);

    await save(TWO.replace('"B."', '"B, in place."'));
    await vi.waitFor(() => expect(store.state().memories.knowledge?.entries[1]?.text).toBe("B, in place."), { timeout: 5_000 });

    const beside = path.join(folder, "memories.jsonc.editor");
    await writeFile(beside, TWO.replace('"B."', '"B, through a new file."'));
    await rename(beside, store.file);
    await vi.waitFor(() => expect(store.state().memories.knowledge?.entries[1]?.text).toBe("B, through a new file."), { timeout: 5_000 });
    expect(times()).toBeGreaterThanOrEqual(2);
  }, 15_000);

  it("doesn't take its own write for someone else's", async () => {
    const store = await open({ watch: true });
    const times = heard(store);
    await know(store, "A.");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(times()).toBe(1);
  });

  it("counts as no memory at all once it's taken away", async () => {
    await save(TWO);
    const store = await open();
    const times = heard(store);
    await rm(store.file);
    await store.reload();
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
    expect(times()).toBe(1);
  });
});

describe("a file that can't be read", () => {
  const BROKEN = TWO.replace('"A.", // first', '"A." // first');
  const NEAR = "memories.jsonc can't be read: near line 6, a comma is missing.";

  it("changes nothing: what was read before stays in use, and the problem says where", async () => {
    await save(TWO);
    const store = await open();
    const times = heard(store);
    await save(BROKEN);
    await store.reload();
    expect(store.state()).toEqual({ memories: TWO_READ, problems: [{ line: 6, message: `${NEAR} Until that's fixed, sluis goes by the memories it read before.` }], exists: true });
    expect(times()).toBe(1);
    // Fixed: read again, and the problem is gone.
    await save(TWO.replace('"B."', '"B, fixed."'));
    await store.reload();
    expect(store.state().problems).toEqual([]);
    expect(store.state().memories.knowledge?.entries[1]).toEqual(mine("B, fixed."));
  });

  it("counts for nothing when it's like that from the start", async () => {
    await save(BROKEN);
    const store = await open();
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [{ line: 6, message: `${NEAR} Until that's fixed, nothing in the file counts.` }], exists: true });
  });

  it("is never written over: a change is refused with what to do", async () => {
    await save(TWO);
    const store = await open();
    await save(BROKEN);
    let ran = false;
    const change = store.update((stored) => ({ next: withKnowledge(stored, null), done: () => void (ran = true) }));
    expect(await refusal(change)).toBe(`${NEAR} sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away.`);
    expect(ran).toBe(false);
    expect(await fileText()).toBe(BROKEN);
    expect(store.state().memories).toEqual(TWO_READ);
    // Nor is one made over it, or anything asked that changes nothing refused.
    await store.create();
    expect(await fileText()).toBe(BROKEN);
    expect(await store.update((stored) => ({ next: stored, done: () => "nothing to write" }))).toBe("nothing to write");
  });

  it("says so when the file can't be opened at all, and writes nothing", async () => {
    await mkdir(path.join(folder, MEMORIES_FILE));
    const store = await open();
    const { memories, problems, exists } = store.state();
    expect([memories, exists]).toEqual([NO_MEMORIES, true]);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toMatch(/^memories\.jsonc can't be opened: .+ Until it can, sluis goes by the memories it comes with\.$/);
    expect(await refusal(know(store, "A."))).toMatch(/^memories\.jsonc can't be opened: .+ sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away\.$/);
    expect(await refusal(store.clear())).toMatch(/^memories\.jsonc couldn't be removed: .+ Every memory is as it was\.$/);
    // Once it's a file, it's read.
    await rm(path.join(folder, MEMORIES_FILE), { recursive: true });
    await save(TWO);
    await store.reload();
    expect(store.state()).toEqual({ memories: TWO_READ, problems: [], exists: true });
  });
});

describe("a memory with a mistake in the file", () => {
  const HALFWAY = TWO.replace('"keepsInMind": ["Titles are in Dutch."]', '"keepsInMind": "Titles are in English."').replace('"B."', '"B, changed in the same save."');
  const WRONG = "fields.title.keepsInMind has to be a list of sentences, between [ and ].";

  it("keeps what was read of it before, while the others are read", async () => {
    await save(TWO);
    const store = await open();
    await save(HALFWAY);
    await store.reload();
    expect(store.state()).toEqual({
      memories: { knowledge: { entries: [mine("A."), mine("B, changed in the same save.")] }, fields: TWO_READ.fields },
      problems: [{ message: `${WRONG} Until that's fixed, sluis goes by what it read of this memory before.`, line: 11, memory: "title" }],
      exists: true,
    });
    // Fixed: the file's own again.
    await save(HALFWAY.replace('"Titles are in English."', '["Titles are in English."]'));
    await store.reload();
    expect(store.state().problems).toEqual([]);
    expect(store.state().memories.fields.title?.entries).toEqual([mine("Titles are in English.")]);
  });

  it("is as sluis comes with it when it was never read", async () => {
    await save(HALFWAY);
    const store = await open();
    expect(store.state().memories).toEqual(knowing("A.", "B, changed in the same save."));
    expect(store.state().problems).toEqual([{ message: `${WRONG} Until that's fixed, nothing of this memory is read.`, line: 11, memory: "title" }]);
  });

  it("can't be changed until the file is fixed, and the refusal names it", async () => {
    await save(TWO);
    const store = await open();
    await save(HALFWAY);
    let ran = false;
    const change = store.update((stored) => ({ next: withFieldMemory(stored, "title", field("title", { on: false })), done: () => void (ran = true) }));
    expect(await refusal(change)).toBe(`Title's memory can't be changed while memories.jsonc has a mistake in it, on line 11: ${WRONG} Nothing was saved: fix it in the file first.`);
    expect(await refusal(store.update((stored) => ({ next: withFieldMemory(stored, "title", null), done: () => undefined })))).toContain("Title's memory can't be changed");
    expect(ran).toBe(false);
    expect(await fileText()).toBe(HALFWAY);
  });

  it("stays as I wrote it while another memory is changed", async () => {
    await save(TWO);
    const store = await open();
    await save(HALFWAY);
    await know(store, "A.");
    await setField(store, field("priority", { task: "Pick one." }));
    expect(await fileText()).toBe(
      HALFWAY.replace('      "A.", // first\n      "B, changed in the same save."\n', '      "A." // first\n').replace(
        '      "keepsInMind": "Titles are in English."\n    }\n',
        '      "keepsInMind": "Titles are in English."\n    },\n    "priority": {\n      "task": "Pick one."\n    }\n',
      ),
    );
    // What's in use for it is still what was read before.
    expect(store.state().memories).toEqual({ knowledge: { entries: [mine("A.")] }, fields: { title: TWO_READ.fields.title, priority: field("priority", { task: "Pick one." }) } });
    expect(store.state().problems.map((problem) => problem.memory)).toEqual(["title"]);
  });

  it("names the general knowledge when that's the one", async () => {
    await save(TWO.replace('"B."', '""'));
    const store = await open();
    expect(store.state().problems).toEqual([{ message: "knowledge.knows[2] is empty. Write a sentence there, or take the line out. Until that's fixed, nothing of this memory is read.", line: 6, memory: "knowledge" }]);
    expect(await refusal(know(store, "C."))).toBe(
      "General knowledge can't be changed while memories.jsonc has a mistake in it, on line 6: knowledge.knows[2] is empty. Write a sentence there, or take the line out. Nothing was saved: fix it in the file first.",
    );
    // A field's memory is still mine to change.
    await setField(store, field("title", { mayAsk: true, entries: [mine("Titles are in Dutch.")] }));
    expect(await fileText()).toBe(TWO.replace('"B."', '""').replace('    "title": {\n', '    "title": {\n      "mayAsk": true,\n'));
  });

  it("says where a switch left in the general knowledge went, and changes none of it until the line is out", async () => {
    // A file from before whether the agent reads it became a setting.
    await save(TWO.replace('    "knows": [', '    "on": false,\n    "knows": ['));
    const store = await open();
    expect(store.state().problems).toEqual([
      {
        message: 'knowledge has "on", which it no longer takes: whether the agent reads it is General knowledge, in Settings, under AI, Memories. Take the line out. Until that\'s fixed, nothing of this memory is read.',
        line: 4,
        memory: "knowledge",
      },
    ]);
    expect(store.state().memories).toEqual({ knowledge: null, fields: TWO_READ.fields });
    expect(await refusal(know(store, "C."))).toMatch(/^General knowledge can't be changed while memories\.jsonc has a mistake in it, on line 4: knowledge has "on"/);
    // With the line out, the list is read again as it is.
    await save(TWO);
    await store.reload();
    expect(store.state()).toMatchObject({ memories: TWO_READ, problems: [] });
  });

  it("passes over a line that means nothing, with its line and no memory", async () => {
    await save(TWO.replace('  "fields": {', '  "notes": "mine",\n  "fields": {\n    "colour": {},'));
    const store = await open();
    expect(store.state().memories).toEqual(TWO_READ);
    expect(store.state().problems.map(({ line, memory }) => [line, memory])).toEqual([
      [9, undefined],
      [11, undefined],
    ]);
    await know(store, "A.", "B.", "C.");
    expect(await fileText()).toContain('  "notes": "mine",\n  "fields": {\n    "colour": {},\n');
  });
});

describe("making and clearing the file", () => {
  it("makes a new one where there's none, and leaves one that's there", async () => {
    const store = await open();
    const times = heard(store);
    await store.create();
    expect(await fileText()).toBe(NEW_MEMORIES_FILE);
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: true });
    expect(times()).toBe(1);
    expect(readMemoriesText(await fileText())).toMatchObject({ readable: true, problems: [] });

    await save(TWO);
    await store.create();
    expect(await fileText()).toBe(TWO);
  });

  it("removes the file, and every memory is as sluis comes with it", async () => {
    await save(TWO);
    const store = await open();
    const times = heard(store);
    await store.clear();
    expect(await readdir(folder)).toEqual([MEMORIES_SCHEMA_FILE]);
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
    expect(times()).toBe(1);
    // Without a file there's nothing to remove, and nobody to tell.
    await store.clear();
    expect(times()).toBe(1);
    // The next change starts a new one.
    await know(store, "A.");
    expect(await fileText()).toBe(newFileKnowing("A."));
  });

  it("removes one that can't be read too: that's what taking the file away is", async () => {
    await save("{ not json");
    const store = await open();
    expect(store.state().problems).toHaveLength(1);
    await store.clear();
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
  });
});

describe("through the store", () => {
  const NOW = new Date("2026-12-14T09:30:00.000Z");

  it("a memory is changed by core's rules and kept in the file", async () => {
    const store = await open();
    expect(await saveKnowledge(store, { entries: [{ text: "Sprints run two weeks." }] }, "agent", NOW)).toMatchObject({ knowledge: { entries: [{ text: "Sprints run two weeks.", by: "agent" }] } });
    expect(await saveFieldMemory(store, "title", { entries: [{ text: "Titles are in Dutch." }] }, "me", NOW)).toMatchObject({ agent: { field: "title" } });
    const text = await fileText();
    expect(text).toContain('      { "text": "Sprints run two weeks.", "by": "agent", "at": "2026-12-14T09:30:00.000Z" }\n');
    expect(text).toContain('        { "text": "Titles are in Dutch.", "at": "2026-12-14T09:30:00.000Z" }\n');
    // And read from it by another store on the same folder.
    expect((await readKnowledge(await open())).entries.map((entry) => entry.text)).toEqual(["Sprints run two weeks."]);
  });

  it("the New item dialog's description and what a memory follows are kept in the file, with its comments, and read back", async () => {
    await save(TWO);
    const store = await open();
    expect(await saveFieldMemory(store, "newDescription", { follows: [], entries: [{ text: "Always a ## Steps heading." }] }, "me", NOW)).toMatchObject({
      agent: { field: "newDescription", label: "New item description", memory: { follows: [], entries: [{ text: "Always a ## Steps heading." }], asCame: false } },
    });
    expect(await saveFieldMemory(store, "title", { follows: ["newTitle", "description"] }, "me", NOW)).toMatchObject({ agent: { memory: { follows: ["newTitle", "description"] } } });
    expect(await fileText()).toBe(
      TWO.replace('    "title": {\n', '    "title": {\n      "follows": ["newTitle","description"],\n').replace(
        '"keepsInMind": ["Titles are in Dutch."]\n    }\n',
        '"keepsInMind": ["Titles are in Dutch."]\n    },\n    "newDescription": {\n      "follows": [],\n      "keepsInMind": [\n        { "text": "Always a ## Steps heading.", "at": "2026-12-14T09:30:00.000Z" }\n      ]\n    }\n',
      ),
    );
    expect(await fileText()).toContain("// What it should know.");
    expect(await fileText()).toContain('"A.", // first');

    // Another store on the folder reads the same.
    const other = await open();
    expect(other.state().problems).toEqual([]);
    expect(other.state().memories.fields).toEqual({
      title: field("title", { follows: ["newTitle", "description"], entries: [mine("Titles are in Dutch.")] }),
      newDescription: field("newDescription", { follows: [], entries: [{ text: "Always a ## Steps heading.", by: "me", at: NOW.toISOString() }] }),
    });
    expect((await readFieldAgent(other, "newDescription")).memory?.follows).toEqual([]);
  });

  it("what a memory follows goes from the file when it's back to as sluis comes", async () => {
    await save(TWO);
    const store = await open();
    await saveFieldMemory(store, "title", { follows: ["newTitle"] }, "me", NOW);
    await saveFieldMemory(store, "newTitle", { follows: ["title", "description"] }, "me", NOW);
    expect(await fileText()).toContain('      "follows": ["newTitle"],\n');
    expect(await fileText()).toContain('    "newTitle": {\n      "follows": ["title","description"]\n    }');

    // The title's back to none, as it comes: its line goes and the rest stays as I wrote it.
    expect(await saveFieldMemory(store, "title", { follows: null }, "me", NOW)).toMatchObject({ agent: { memory: { follows: [] } } });
    // The New item dialog's title back to the one sluis has it follow: nothing is left of it, so it goes whole.
    expect(await saveFieldMemory(store, "newTitle", { follows: ["title"] }, "me", NOW)).toMatchObject({ agent: { memory: { follows: ["title"], asCame: true } } });
    expect(await fileText()).toBe(TWO);
    expect(store.state().memories).toEqual(TWO_READ);

    // Following none is kept, and taking the memory away leaves the file as it was.
    await saveFieldMemory(store, "newTitle", { follows: [] }, "me", NOW);
    expect((await readFieldAgent(store, "newTitle")).memory).toMatchObject({ follows: [], asCame: false });
    expect(await removeFieldMemory(store, "newTitle")).toBe(true);
    expect(await fileText()).toBe(TWO);
  });

  it("keeps the rules sluis comes with out of the file until I change them: emptied is [], back to them is no line, and the reset puts them back", async () => {
    const store = await open();
    const rules = FIELD_AGENTS.title.rules;
    // As sluis comes: no file, and the rules are what the Title keeps in mind.
    expect((await readFieldAgent(store, "title")).memory?.entries.map(({ text, by }) => ({ text, by }))).toEqual(rules.map((text) => ({ text, by: "sluis" })));

    // One of mine after them: the list is written whole, sluis's as sluis's.
    const kept = (await readFieldAgent(store, "title")).memory!.entries.map(({ id, text }) => ({ id, text }));
    await saveFieldMemory(store, "title", { entries: [...kept, { text: "Titles are in Dutch." }] }, "me", NOW);
    const listed = await fileText();
    for (const rule of rules) expect(listed).toContain(`        { "text": ${JSON.stringify(rule)}, "by": "sluis" },\n`);
    expect(listed).toContain('        { "text": "Titles are in Dutch.", "at": "2026-12-14T09:30:00.000Z" }\n');
    expect((await open()).state().memories.fields.title?.entries).toEqual([...rules.map((text) => ({ text, by: "sluis", at: null })), { text: "Titles are in Dutch.", by: "me", at: NOW.toISOString() }]);

    // All of them taken out: nothing in mind, which the file keeps as [].
    await saveFieldMemory(store, "title", { entries: [] }, "me", NOW);
    expect(await fileText()).toBe(NEW_MEMORIES_FILE.replace('"fields": {}', '"fields": {\n    "title": {\n      "keepsInMind": []\n    }\n  }'));
    expect((await readFieldAgent(await open(), "title")).memory).toMatchObject({ entries: [], asCame: false });

    // Sluis's rules again, in their order: as it came, so the field's line goes.
    expect(await saveFieldMemory(store, "title", { entries: rules.map((text) => ({ text })) }, "me", NOW)).toMatchObject({ agent: { memory: { asCame: true } } });
    expect(await fileText()).toBe(NEW_MEMORIES_FILE);

    // And the reset takes what I kept away, the rules back with it.
    await saveFieldMemory(store, "description", { on: false, entries: [] }, "me", NOW);
    expect(await removeFieldMemory(store, "description")).toBe(true);
    expect(await fileText()).toBe(NEW_MEMORIES_FILE);
    expect((await readFieldAgent(store, "description")).memory?.entries.map((entry) => entry.text)).toEqual(FIELD_AGENTS.description.rules);
  });

  it("reads a rule of sluis's in the file as sluis's, and the rules written out as sluis comes", async () => {
    const second = FIELD_AGENTS.title.rules[1]!;
    await save(`{\n  "fields": {\n    "title": { "keepsInMind": [{ "text": ${JSON.stringify(second)}, "by": "sluis" }, "Mine."] },\n    "description": { "keepsInMind": ${JSON.stringify(FIELD_AGENTS.description.rules)} }\n  }\n}\n`);
    const store = await open();
    expect(store.state().problems).toEqual([]);
    expect(store.state().memories.fields).toEqual({ title: field("title", { entries: [{ text: second, by: "sluis", at: null }, mine("Mine.")] }) });
    expect((await readFieldAgent(store, "description")).memory).toMatchObject({ asCame: true });
  });

  it("refuses a memory that follows itself, and writes nothing", async () => {
    await save(TWO);
    const store = await open();
    expect(await saveFieldMemory(store, "newTitle", { follows: ["newTitle"] }, "me", NOW)).toEqual({ problem: "New item title's agent can't follow itself: name another field's memory." });
    expect(await fileText()).toBe(TWO);
  });
});

describe("memories kept in memory", () => {
  it("start empty, or with what they're given, and have no file", async () => {
    const empty = memoriesInMemory();
    expect(empty.file).toBe("memories.jsonc (in memory)");
    expect(empty.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
    const given = memoriesInMemory(TWO_READ);
    expect(given.state()).toEqual({ memories: TWO_READ, problems: [], exists: true });
    expect(await given.read()).toEqual(TWO_READ);
    await given.create();
    await given.reload();
    expect(given.state().memories).toEqual(TWO_READ);
    expect(await readdir(folder)).toEqual([]);
  });

  it("take a change, tell who listens, and answer with what's done after it", async () => {
    const store = memoriesInMemory();
    const times = heard(store);
    const answer = await store.update((stored) => ({ next: withKnowledge(stored, { entries: [mine("A.")] }), done: () => store.state().memories.knowledge?.entries.length }));
    expect(answer).toBe(1);
    expect(store.state()).toEqual({ memories: knowing("A."), problems: [], exists: true });
    expect(times()).toBe(1);
    // Nothing to change: nobody is told.
    expect(await store.update((stored) => ({ next: structuredClone(stored), done: () => "the same" }))).toBe("the same");
    expect(await store.update(() => ({ done: () => "nothing asked" }))).toBe("nothing asked");
    expect(times()).toBe(1);
    await expect(store.update(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(store.state().memories).toEqual(knowing("A."));
  });

  it("are emptied by a clear, and stop telling once closed", async () => {
    const store = memoriesInMemory(TWO_READ);
    const times = heard(store);
    await store.clear();
    expect(store.state()).toEqual({ memories: NO_MEMORIES, problems: [], exists: false });
    expect(times()).toBe(1);
    store.close();
    await know(store, "A.");
    expect(times()).toBe(1);
    expect(await store.read()).toEqual(knowing("A."));
  });

  it("go through core's rules the same way", async () => {
    const store = memoriesInMemory();
    expect(await saveKnowledge(store, { entries: [{ text: "A." }] }, "me", new Date("2026-12-14T09:30:00.000Z"))).toMatchObject({ knowledge: { entries: [{ text: "A." }] } });
    expect((await readKnowledge(store)).entries).toHaveLength(1);
  });
});
