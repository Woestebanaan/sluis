/**
 * The memories of a database from before they were a file, moved into memories.jsonc
 * (memories-move.ts; PLAN.md M30, "Where they're kept"): on a test database with the table
 * field_memories made by hand, as 0.64 left it, and a folder of the test's own.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { StoredMemories } from "@planner/core";
import type { Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openMemoriesStore } from "@planner/memories";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { moveMemoriesToFile } from "./memories-move";

const scratch = mkdtempSync(path.join(tmpdir(), "sluis-memories-move-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let db: Db;
let close: () => Promise<void>;
let folder: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = mkdtempSync(path.join(scratch, "data-"));
});
afterEach(async () => {
  await close();
});

const AT = "2026-12-12T09:00:00.000Z";
const file = () => path.join(folder, "memories.jsonc");

/** The table as migration 0027 made it and 0.64 used it: a sentence had an id, and a row said who changed it last. */
async function tableOfBefore(rows: { field: string; task: string | null; on?: boolean; mayAsk?: boolean; entries: { id: string; text: string; by: "me" | "agent"; at: string }[] }[]): Promise<void> {
  await db.execute(
    sql.raw(
      "CREATE TABLE field_memories (field text PRIMARY KEY, task text, switched_on boolean NOT NULL, may_ask boolean NOT NULL, entries jsonb NOT NULL, changed_by text, changed_at timestamptz)",
    ),
  );
  for (const row of rows) {
    await db.execute(
      sql`insert into field_memories (field, task, switched_on, may_ask, entries, changed_by, changed_at) values (${row.field}, ${row.task}, ${row.on ?? true}, ${row.mayAsk ?? false}, ${JSON.stringify(row.entries)}::jsonb, 'me', ${AT}::timestamptz)`,
    );
  }
}

/** What the file in the folder says, read as sluis reads it when it starts. */
async function inTheFile(): Promise<{ memories: StoredMemories; problems: unknown[] }> {
  const store = await openMemoriesStore({ folder, watch: false });
  try {
    return { memories: store.state().memories, problems: store.state().problems };
  } finally {
    store.close();
  }
}

const ROWS = [
  { field: "title", task: null, entries: [{ id: "mem_1", text: "Titles are in Dutch.", by: "me" as const, at: AT }] },
  { field: "priority", task: "Say how urgent it is.", on: false, entries: [{ id: "mem_2", text: "A security bug is at least High.", by: "agent" as const, at: AT }] },
  // As sluis came with it: nothing to move.
  { field: "description", task: null, entries: [] },
  // A field that never had the task it needs: no agent, so nothing to move.
  { field: "points", task: null, entries: [{ id: "mem_3", text: "Fibonacci only.", by: "me" as const, at: AT }] },
];

describe("a database's memories, moved into memories.jsonc", () => {
  it("writes what I changed about each field's agent into the file, with who wrote each sentence and when, and without its id", async () => {
    await tableOfBefore(ROWS);
    await moveMemoriesToFile(db, folder);

    expect(await inTheFile()).toEqual({
      memories: {
        knowledge: null,
        fields: {
          title: { field: "title", task: null, on: true, mayAsk: false, follows: null, entries: [{ text: "Titles are in Dutch.", by: "me", at: AT }] },
          priority: { field: "priority", task: "Say how urgent it is.", on: false, mayAsk: false, follows: null, entries: [{ text: "A security bug is at least High.", by: "agent", at: AT }] },
        },
      },
      problems: [],
    });
    const text = readFileSync(file(), "utf8");
    // A new file, with the comments one starts with, and nothing of the database's own in it.
    expect(text).toMatch(/^\/\/ sluis's memories/);
    expect(text).not.toMatch(/mem_\d|"description"|"points"|Fibonacci/);
    // The table is the migration's to take away, not this step's.
    expect((await db.execute<{ n: number }>(sql`select count(*)::int as n from field_memories`)).rows[0]?.n).toBe(ROWS.length);
  });

  it("keeps what the file already says about a field, and adds the fields it says nothing about", async () => {
    await tableOfBefore(ROWS);
    const mine = '{\n  // Mine, written before the move.\n  "fields": {\n    "title": { "keepsInMind": ["Titles are in English."] }\n  }\n}\n';
    writeFileSync(file(), mine);
    await moveMemoriesToFile(db, folder);

    const { memories, problems } = await inTheFile();
    expect(problems).toEqual([]);
    expect(memories.fields.title?.entries).toEqual([{ text: "Titles are in English.", by: "me", at: null }]);
    expect(memories.fields.priority).toMatchObject({ task: "Say how urgent it is.", on: false });
    expect(readFileSync(file(), "utf8")).toContain("// Mine, written before the move.");

    // A second start finds the same file and changes nothing in it.
    const after = readFileSync(file(), "utf8");
    await moveMemoriesToFile(db, folder);
    expect(readFileSync(file(), "utf8")).toBe(after);
  });

  it("moves a field's empty list as the rules sluis comes with now: the table had none to start with", async () => {
    await tableOfBefore([{ field: "description", task: null, on: false, entries: [] }]);
    await moveMemoriesToFile(db, folder);

    expect(await inTheFile()).toEqual({
      memories: { knowledge: null, fields: { description: { field: "description", task: null, on: false, mayAsk: false, follows: null, entries: null } } },
      problems: [],
    });
    // Its switch is written, and no list: none to say it keeps nothing in mind.
    const text = readFileSync(file(), "utf8");
    expect(text).toContain('"description": {\n      "on": false\n    }');
    expect(text).not.toContain('"keepsInMind": []');
  });

  it("makes no file for a database that has no such table, or nothing in it worth moving", async () => {
    await moveMemoriesToFile(db, folder);
    expect(existsSync(file())).toBe(false);

    await tableOfBefore(ROWS.filter((row) => row.field === "description" || row.field === "points"));
    await moveMemoriesToFile(db, folder);
    expect(existsSync(file())).toBe(false);
  });

  it("goes on with the start when the file can't take them, and leaves the file as it is", async () => {
    await tableOfBefore(ROWS);
    const broken = '{ "fields": { "title": { "keepsInMind": ["Titles are in English." "No ids."] } } }\n';
    writeFileSync(file(), broken);
    await expect(moveMemoriesToFile(db, folder)).resolves.toBeUndefined();
    expect(readFileSync(file(), "utf8")).toBe(broken);
  });
});
