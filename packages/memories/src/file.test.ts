/**
 * memories.jsonc as text (file.ts; PLAN.md M30, "Where they're kept"): what a text reads as and
 * where its mistakes are, and that a change touches the lines it's about and no other, in a
 * file sluis made and in ones written by hand.
 */
import { FIELD_AGENTS, MEMORY_NAMES, MemoriesFileError, NEW_MEMORIES_FILE, NO_MEMORIES, type MemoryName, type StoredFieldMemory, type StoredMemories, type StoredMemoryEntry } from "@planner/core";
import { describe, expect, it } from "vitest";
import { changeMemoriesText, readMemoriesText } from "./file";

const AT = "2026-12-14T09:30:00.000Z";
const mine = (text: string): StoredMemoryEntry => ({ text, by: "me", at: null });
const agents = (text: string, at: string | null = AT): StoredMemoryEntry => ({ text, by: "agent", at });
const knowing = (entries: StoredMemoryEntry[]): StoredMemories => ({ knowledge: { entries }, fields: {} });
const field = (name: StoredFieldMemory["field"], rest: Partial<Omit<StoredFieldMemory, "field">> = {}): StoredFieldMemory => ({ field: name, task: null, on: true, mayAsk: false, follows: null, entries: null, ...rest });

const of = (memories: StoredMemories, name: MemoryName) => (name === "knowledge" ? memories.knowledge : memories.fields[name]) ?? null;

/** What a text reads as. It has to be readable. */
function reads(text: string): StoredMemories {
  const read = readMemoriesText(text);
  if (!read.readable) throw new Error(`Not readable: ${read.problems.map((problem) => problem.message).join(" ")}`);
  return read.reading.memories;
}

/** The text with the memories changed to `after`, which it has to read as from then on, but for the ones left alone. */
function changed(text: string, after: StoredMemories, skip: MemoryName[] = []): string {
  const next = changeMemoriesText(text, reads(text), after, skip);
  const now = reads(next);
  for (const name of MEMORY_NAMES) if (!skip.includes(name)) expect(of(now, name), name).toEqual(of(after, name));
  return next;
}

/** A text with one part of it replaced, which has to be there once: what a change must give, to the letter. */
function withPart(text: string, part: string, instead: string): string {
  expect(text.split(part).length, part).toBe(2);
  return text.replace(part, instead);
}

const comments = (text: string): string[] => text.match(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g) ?? [];

/** A file written by hand: comments above, behind and between, a blank line, and both kinds of sentence. */
const BY_HAND = `// My own notes for sluis.
{
  // What it should know.
  "knowledge": {
    "knows": [
      "A.", // first
      // about B
      "B.",

      /* the last */
      { "text": "C.", "by": "agent", "at": "${AT}" }
    ]
  },
  "fields": {
    // Titles, as the team writes them.
    "title": {
      "keepsInMind": [
        "Titles are in Dutch." // keep
      ]
    }
  }
}
`;
const HAND = { a: mine("A."), b: mine("B."), c: agents("C."), dutch: mine("Titles are in Dutch.") };
const byHand = (entries: StoredMemoryEntry[]): StoredMemories => ({ knowledge: { entries }, fields: { title: field("title", { entries: [HAND.dutch] }) } });

describe("reading a text", () => {
  it("reads the general knowledge and each field's memory", () => {
    const read = readMemoriesText(BY_HAND);
    expect(read).toMatchObject({ readable: true, problems: [] });
    expect(reads(BY_HAND)).toEqual(byHand([HAND.a, HAND.b, HAND.c]));
  });

  it("takes a new file, an empty one and one of only comments as saying nothing", () => {
    for (const text of [NEW_MEMORIES_FILE, "", "  \n", "// nothing yet\n/* at all */\n"]) {
      expect(readMemoriesText(text), JSON.stringify(text)).toEqual({ readable: true, reading: { memories: NO_MEMORIES, problems: [], broken: [] }, problems: [] });
    }
  });

  it("allows a comma after the last line", () => {
    expect(reads('{\n  "knowledge": { "knows": ["A.", "B.",], },\n}\n')).toEqual(knowing([mine("A."), mine("B.")]));
  });

  it("doesn't read a text with a mistake in it, and says the line it's near", () => {
    const cases: [string, number, string][] = [
      ['{\n  "knowledge": {\n    "knows": ["A." "B."]\n  }\n}\n', 3, "a comma is missing"],
      ['{\n  "knowledge": { "knows": ["A."] }\n', 3, "a closing } is missing"],
      ['{\n  "fields": {\n    title: {}\n  }\n}\n', 3, "there's a character that doesn't belong"],
      ['{\n  "knowledge": { "knows": ["A.] }\n}\n', 2, "a text isn't closed with a double quote"],
      ['{}\n\n{}\n', 3, "there's something after the closing }"],
    ];
    for (const [text, line, what] of cases) {
      expect(readMemoriesText(text), text).toEqual({ readable: false, problems: [{ line, message: `memories.jsonc can't be read: near line ${line}, ${what}.` }] });
    }
  });

  it("doesn't read a text that isn't one object", () => {
    const read = readMemoriesText('// a list\n["A."]\n');
    expect(read.readable).toBe(false);
    expect(read.problems).toEqual([{ line: 2, message: "memories.jsonc can't be read: near line 2, there's something other than one object. It has to be one, its memories between { and }." }]);
  });

  it("doesn't read a text with a name twice in one object, wherever it is", () => {
    const twice = '{\n  "fields": {\n    "title": { "keepsInMind": ["A."] },\n    "title": { "keepsInMind": ["B."] }\n  }\n}\n';
    expect(readMemoriesText(twice)).toEqual({ readable: false, problems: [{ line: 4, message: `memories.jsonc can't be read: near line 4, "title" is there twice. Take one of the two out.` }] });
    expect(readMemoriesText('{\n  "knowledge": { "knows": [] },\n  "knowledge": {}\n}')).toMatchObject({ readable: false, problems: [{ line: 3 }] });
    expect(readMemoriesText('{ "knowledge": { "knows": [\n{ "text": "A.",\n"text": "B." }] } }')).toMatchObject({ readable: false, problems: [{ line: 3 }] });
    // The same name in two objects is two names.
    expect(readMemoriesText('{ "fields": { "title": { "on": false }, "description": { "on": false } } }').readable).toBe(true);
  });

  it("reads a switch left in the general knowledge as a mistake at its line, which says where it went, and the fields beside it", () => {
    const text = '{\n  "knowledge": {\n    "on": false,\n    "knows": ["A."]\n  },\n  "fields": { "title": { "keepsInMind": ["Dutch."] } }\n}\n';
    const read = readMemoriesText(text);
    if (!read.readable) throw new Error("readable");
    expect(read.reading.broken).toEqual(["knowledge"]);
    expect(read.reading.memories).toEqual({ knowledge: null, fields: { title: field("title", { entries: [mine("Dutch.")] }) } });
    expect(read.problems).toEqual([{ line: 3, memory: "knowledge", message: 'knowledge has "on", which it no longer takes: whether the agent reads it is General knowledge, in Settings, under AI, Memories. Take the line out.' }]);
    // Its lines are left as I wrote them while the mistake is there, whatever else changes.
    const next = changed(text, { knowledge: knowing([mine("B.")]).knowledge, fields: { title: field("title", { mayAsk: true, entries: [mine("Dutch.")] }) } }, ["knowledge"]);
    expect(next.startsWith('{\n  "knowledge": {\n    "on": false,\n    "knows": ["A."]\n  },\n')).toBe(true);
    expect(next).not.toContain("B.");
  });

  it("reads the other memories beside one with a mistake, and says each mistake's line and memory", () => {
    const text = [
      "{", //                                         1
      '  "notes": "mine",', //                        2
      '  "knowledge": {', //                          3
      '    "knows": [', //                            4
      '      "A.",', //                               5
      '      ""', //                                  6
      "    ]", //                                     7
      "  },", //                                      8
      '  "fields": {', //                             9
      '    "title": { "keepsInMind": ["Dutch."] },', // 10
      '    "priority": {', //                         11
      '      "keepsInMind": ["Urgent is rare."]', //  12
      "    },", //                                    13
      '    "colour": {},', //                         14
      '    "description": {', //                      15
      '      "on": false,', //                        16
      '      "rules": []', //                         17
      "    }", //                                     18
      "  }", //                                       19
      "}", //                                         20
    ].join("\n");
    const read = readMemoriesText(text);
    if (!read.readable) throw new Error("readable");
    expect(read.reading.memories).toEqual({ knowledge: null, fields: { title: field("title", { entries: [mine("Dutch.")] }) } });
    expect(read.reading.broken).toEqual(["knowledge", "priority", "description"]);
    expect(read.problems.map(({ line, memory }) => [line, memory])).toEqual([
      [2, undefined],
      [6, "knowledge"],
      [11, "priority"],
      [14, undefined],
      [17, "description"],
    ]);
    expect(read.problems.map((problem) => problem.message)).toEqual(read.reading.problems.map((problem) => problem.message));
    expect(read.problems[1]?.message).toContain("knowledge.knows[2] is empty");
    // One that's passed over carries no memory at all, not an empty one.
    expect(Object.hasOwn(read.problems[0] ?? {}, "memory")).toBe(false);
  });

  it("says the line a name is on for a mistake in a value that runs over several", () => {
    const read = readMemoriesText('{\n  "knowledge":\n    {\n      "knows":\n        "A."\n    }\n}');
    expect(read.problems.map(({ line, memory }) => [line, memory])).toEqual([[4, "knowledge"]]);
  });
});

describe("changing a file sluis made", () => {
  const SPRINTS = mine("Sprints run two weeks.");
  const ONE = withPart(NEW_MEMORIES_FILE, '"knows": []', '"knows": [\n      "Sprints run two weeks."\n    ]');

  it("writes the first sentence into the empty list, and leaves every other line", () => {
    expect(changed(NEW_MEMORIES_FILE, knowing([SPRINTS]))).toBe(ONE);
  });

  it("adds a sentence the agent wrote on one line, with who and when", () => {
    const two = changed(ONE, knowing([SPRINTS, agents("Releases go out on Thursday.")]));
    expect(two).toBe(withPart(ONE, '"Sprints run two weeks."\n', `"Sprints run two weeks.",\n      { "text": "Releases go out on Thursday.", "by": "agent", "at": "${AT}" }\n`));
    // Without a moment, and mine with one: only what a sentence carries is written.
    const more = changed(two, knowing([SPRINTS, agents("Releases go out on Thursday."), agents("No moment.", null), { text: "Mine, then.", by: "me", at: AT }]));
    expect(more).toContain(`      { "text": "No moment.", "by": "agent" },\n      { "text": "Mine, then.", "at": "${AT}" }\n    ]`);
  });

  it("closes the list again when its last sentence goes: the file is as it was made", () => {
    expect(changed(ONE, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
    const full = changed(ONE, { knowledge: { entries: [SPRINTS, agents("B.")] }, fields: { title: field("title", { mayAsk: true, entries: [mine("Dutch.")] }), priority: field("priority", { task: "Pick one.", on: false }) } });
    expect(changed(full, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
  });

  it("takes nothing known, and a field as sluis comes with it, as nothing to write: the general knowledge has no switch in the file", () => {
    const nothing: StoredMemories = { knowledge: { entries: [] }, fields: { title: field("title") } };
    expect(changeMemoriesText(NEW_MEMORIES_FILE, NO_MEMORIES, nothing)).toBe(NEW_MEMORIES_FILE);
    expect(changeMemoriesText(ONE, knowing([SPRINTS]), nothing)).toBe(NEW_MEMORIES_FILE);
  });

  it("adds a field whole, under the comment that says what one takes", () => {
    const title = field("title", { mayAsk: true, entries: [mine("Titles are in Dutch."), agents("No ticket numbers.")] });
    const one = changed(NEW_MEMORIES_FILE, { knowledge: null, fields: { title } });
    expect(one).toBe(
      withPart(
        NEW_MEMORIES_FILE,
        '"fields": {}',
        `"fields": {\n    "title": {\n      "mayAsk": true,\n      "keepsInMind": [\n        "Titles are in Dutch.",\n        { "text": "No ticket numbers.", "by": "agent", "at": "${AT}" }\n      ]\n    }\n  }`,
      ),
    );
    // A second one goes where the fields' own order has it: below title, above priority.
    const priority = field("priority", { task: "Pick the priority.", on: false });
    const two = changed(one, { knowledge: null, fields: { title, priority } });
    expect(two).toBe(withPart(one, "      ]\n    }\n  }", '      ]\n    },\n    "priority": {\n      "task": "Pick the priority.",\n      "on": false\n    }\n  }'));
    const three = changed(two, { knowledge: null, fields: { title, priority, description: field("description", { on: false }) } });
    expect(three).toBe(withPart(two, '    "priority": {', '    "description": {\n      "on": false\n    },\n    "priority": {'));
    // And goes whole.
    expect(changed(three, { knowledge: null, fields: { title, priority } })).toBe(two);
    expect(changed(two, { knowledge: null, fields: { title } })).toBe(one);
    expect(changed(one, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
  });

  it("changes a field a line at a time, and leaves out what it starts with", () => {
    const only = (stored: StoredFieldMemory): StoredMemories => ({ knowledge: null, fields: { title: stored } });
    const start = changed(NEW_MEMORIES_FILE, only(field("title", { entries: [mine("Dutch.")] })));

    const task = changed(start, only(field("title", { task: "Write a title.", entries: [mine("Dutch.")] })));
    expect(task).toBe(withPart(start, '    "title": {\n', '    "title": {\n      "task": "Write a title.",\n'));
    const off = changed(task, only(field("title", { task: "Write a title.", on: false, entries: [mine("Dutch.")] })));
    expect(off).toBe(withPart(task, '      "task": "Write a title.",\n', '      "task": "Write a title.",\n      "on": false,\n'));
    const asks = changed(off, only(field("title", { task: "Write a title.", on: false, mayAsk: true, entries: [mine("Dutch.")] })));
    expect(asks).toBe(withPart(off, '      "on": false,\n', '      "on": false,\n      "mayAsk": true,\n'));

    // A task is written over where it is, with what a text needs to be one line.
    const other = changed(asks, only(field("title", { task: 'Write a "short" title.\nIn Dutch.', on: false, mayAsk: true, entries: [mine("Dutch.")] })));
    expect(other).toBe(withPart(asks, '"task": "Write a title."', '"task": "Write a \\"short\\" title.\\nIn Dutch."'));

    // Back, a line at a time: each goes whole.
    expect(changed(other, only(field("title", { task: "Write a title.", on: false, mayAsk: true, entries: [mine("Dutch.")] })))).toBe(asks);
    expect(changed(asks, only(field("title", { task: "Write a title.", on: false, entries: [mine("Dutch.")] })))).toBe(off);
    expect(changed(off, only(field("title", { task: "Write a title.", entries: [mine("Dutch.")] })))).toBe(task);
    expect(changed(task, only(field("title", { entries: [mine("Dutch.")] })))).toBe(start);

    // An emptied list goes with its name, and the comma above it.
    const listless = changed(off, only(field("title", { task: "Write a title.", on: false })));
    expect(listless).toBe(withPart(off, '      "on": false,\n      "keepsInMind": [\n        "Dutch."\n      ]\n', '      "on": false\n'));
    expect(changed(listless, only(field("title", { task: "Write a title.", on: false, entries: [mine("Dutch.")] })))).toBe(off);
    // The last thing a field kept: the field goes, and the file is as it was made.
    expect(changed(start, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
  });

  it("writes a list of a field's own whole where it had none, empties it to [], and takes it out when it's back to sluis's rules", () => {
    const only = (stored: StoredFieldMemory): StoredMemories => ({ knowledge: null, fields: { title: stored } });
    const [first, second] = FIELD_AGENTS.title.rules as [string, string];
    const sluis = (text: string): StoredMemoryEntry => ({ text, by: "sluis", at: null });
    const off = changed(NEW_MEMORIES_FILE, only(field("title", { on: false })));
    expect(off).toBe(withPart(NEW_MEMORIES_FILE, '"fields": {}', '"fields": {\n    "title": {\n      "on": false\n    }\n  }'));

    // From sluis's rules to a list of mine: written whole, sluis's sentences as sluis's.
    const listed = changed(off, only(field("title", { on: false, entries: [sluis(first), sluis(second), mine("Dutch.")] })));
    expect(listed).toBe(
      withPart(off, '      "on": false\n', `      "on": false,\n      "keepsInMind": [\n        { "text": ${JSON.stringify(first)}, "by": "sluis" },\n        { "text": ${JSON.stringify(second)}, "by": "sluis" },\n        "Dutch."\n      ]\n`),
    );
    // A sentence at a time from there on.
    const fewer = changed(listed, only(field("title", { on: false, entries: [sluis(second), mine("Dutch.")] })));
    expect(fewer).toBe(withPart(listed, `        { "text": ${JSON.stringify(first)}, "by": "sluis" },\n`, ""));
    // Emptied, the list stays, as keeping nothing in mind.
    const emptied = changed(fewer, only(field("title", { on: false, entries: [] })));
    expect(emptied).toBe(withPart(off, '      "on": false\n', '      "on": false,\n      "keepsInMind": []\n'));
    // A sentence into the empty list, and out again.
    const one = changed(emptied, only(field("title", { on: false, entries: [mine("Dutch.")] })));
    expect(one).toBe(withPart(emptied, '"keepsInMind": []', '"keepsInMind": [\n        "Dutch."\n      ]'));
    expect(changed(one, only(field("title", { on: false, entries: [] })))).toBe(emptied);
    // Back to sluis's rules: the line goes, with the comma above it.
    expect(changed(emptied, only(field("title", { on: false })))).toBe(off);
    expect(changed(listed, only(field("title", { on: false })))).toBe(off);
    // Keeping nothing in mind is a line of its own for a field that had none in the file, and the field's only one.
    expect(changed(NEW_MEMORIES_FILE, only(field("title", { entries: [] })))).toBe(withPart(NEW_MEMORIES_FILE, '"fields": {}', '"fields": {\n    "title": {\n      "keepsInMind": []\n    }\n  }'));
    expect(changed(off, only(field("title", { on: false, entries: [] })))).toBe(emptied);
  });

  it("writes the New item dialog's agents by their names, after the item's fields", () => {
    const newDescription = field("newDescription", { follows: [], entries: [mine("Steps.")] });
    const one = changed(NEW_MEMORIES_FILE, { knowledge: null, fields: { newDescription } });
    expect(one).toBe(withPart(NEW_MEMORIES_FILE, '"fields": {}', '"fields": {\n    "newDescription": {\n      "follows": [],\n      "keepsInMind": [\n        "Steps."\n      ]\n    }\n  }'));
    // The item's title goes above it, the New item dialog's title between them.
    const title = field("title", { entries: [mine("Dutch.")] });
    const two = changed(one, { knowledge: null, fields: { title, newDescription } });
    expect(two).toBe(withPart(one, '    "newDescription": {', '    "title": {\n      "keepsInMind": [\n        "Dutch."\n      ]\n    },\n    "newDescription": {'));
    const three = changed(two, { knowledge: null, fields: { title, newTitle: field("newTitle", { on: false }), newDescription } });
    expect(three).toBe(withPart(two, '    },\n    "newDescription": {', '    },\n    "newTitle": {\n      "on": false\n    },\n    "newDescription": {'));
    expect(changed(three, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
  });

  it("changes what a field follows on a line of its own, after mayAsk, and takes it out when it's back to sluis's", () => {
    const only = (stored: StoredFieldMemory): StoredMemories => ({ knowledge: null, fields: { [stored.field]: stored } });
    const asks = changed(NEW_MEMORIES_FILE, only(field("title", { on: false, mayAsk: true, entries: [mine("Dutch.")] })));
    const follows = changed(asks, only(field("title", { on: false, mayAsk: true, follows: ["newTitle"], entries: [mine("Dutch.")] })));
    expect(follows).toBe(withPart(asks, '      "mayAsk": true,\n', '      "mayAsk": true,\n      "follows": ["newTitle"],\n'));
    // A list of others is written over where it is.
    const two = changed(follows, only(field("title", { on: false, mayAsk: true, follows: ["newTitle", "description"], entries: [mine("Dutch.")] })));
    expect(two).toBe(withPart(follows, '"follows": ["newTitle"]', '"follows": ["newTitle","description"]'));
    // Back to as sluis comes: the line goes.
    expect(changed(two, only(field("title", { on: false, mayAsk: true, entries: [mine("Dutch.")] })))).toBe(asks);

    // The New item dialog's description, which follows the item's Description as sluis comes: following none is a line, and back to sluis's it's gone with the field.
    const none = changed(NEW_MEMORIES_FILE, only(field("newDescription", { follows: [] })));
    expect(none).toBe(withPart(NEW_MEMORIES_FILE, '"fields": {}', '"fields": {\n    "newDescription": {\n      "follows": []\n    }\n  }'));
    expect(changed(none, NO_MEMORIES)).toBe(NEW_MEMORIES_FILE);
  });

  it("writes into a field I left empty in the file, where it is", () => {
    const empty = withPart(NEW_MEMORIES_FILE, '"fields": {}', '"fields": {\n    // Ours.\n    "title": {}\n  }');
    expect(reads(empty)).toEqual(NO_MEMORIES);
    expect(changed(empty, { knowledge: null, fields: { title: field("title", { entries: [mine("Dutch.")] }) } })).toBe(withPart(empty, '"title": {}', '"title": {\n      "keepsInMind": [\n        "Dutch."\n      ]\n    }'));
  });

  it("makes the part a memory goes in when the file doesn't have it", () => {
    const bare = '{\n  "$schema": "./memories.schema.json"\n}\n';
    const knows = changed(bare, knowing([SPRINTS]));
    expect(knows).toBe('{\n  "$schema": "./memories.schema.json",\n  "knowledge": {\n    "knows": [\n      "Sprints run two weeks."\n    ]\n  }\n}\n');
    const both = changed(knows, { knowledge: { entries: [SPRINTS] }, fields: { labels: field("labels", { task: "Pick labels." }) } });
    expect(both).toBe(withPart(knows, "    ]\n  }\n}", '    ]\n  },\n  "fields": {\n    "labels": {\n      "task": "Pick labels."\n    }\n  }\n}'));
    // The general knowledge goes above the fields, also when the fields were there first.
    const fieldsFirst = changed(bare, { knowledge: null, fields: { labels: field("labels", { task: "Pick labels." }) } });
    expect(changed(fieldsFirst, { knowledge: { entries: [SPRINTS] }, fields: { labels: field("labels", { task: "Pick labels." }) } })).toBe(
      withPart(fieldsFirst, '  "$schema": "./memories.schema.json",\n', '  "$schema": "./memories.schema.json",\n  "knowledge": {\n    "knows": [\n      "Sprints run two weeks."\n    ]\n  },\n'),
    );
  });

  it("starts an object in a file that says nothing, below what's written there", () => {
    expect(changed("", knowing([SPRINTS]))).toBe('{\n  "knowledge": {\n    "knows": [\n      "Sprints run two weeks."\n    ]\n  }\n}\n');
    expect(changed("// Mine.", knowing([SPRINTS]))).toBe('// Mine.\n{\n  "knowledge": {\n    "knows": [\n      "Sprints run two weeks."\n    ]\n  }\n}\n');
    expect(changed("// Mine.\r\n", knowing([SPRINTS]))).toBe('// Mine.\r\n{\r\n  "knowledge": {\r\n    "knows": [\r\n      "Sprints run two weeks."\r\n    ]\r\n  }\r\n}\r\n');
  });
});

describe("changing a file written by hand", () => {
  const { a, b, c } = HAND;
  const NEW = mine("New.");

  it("takes a sentence out as its line, and leaves the comments on lines of their own", () => {
    // The first, with the comment that ends its line.
    expect(changed(BY_HAND, byHand([b, c]))).toBe(withPart(BY_HAND, '      "A.", // first\n', ""));
    // One in the middle: the comment above it stays where it is.
    expect(changed(BY_HAND, byHand([a, c]))).toBe(withPart(BY_HAND, '      "B.",\n', ""));
    // The last: the one above it gives up its comma.
    expect(changed(BY_HAND, byHand([a, b]))).toBe(withPart(withPart(BY_HAND, '"B.",', '"B."'), `      { "text": "C.", "by": "agent", "at": "${AT}" }\n`, ""));
  });

  it("puts a sentence in as a line of its own, wherever it goes", () => {
    expect(changed(BY_HAND, byHand([NEW, a, b, c]))).toBe(withPart(BY_HAND, '"knows": [\n', '"knows": [\n      "New.",\n'));
    expect(changed(BY_HAND, byHand([a, NEW, b, c]))).toBe(withPart(BY_HAND, '"A.", // first\n', '"A.", // first\n      "New.",\n'));
    expect(changed(BY_HAND, byHand([a, b, NEW, c]))).toBe(withPart(BY_HAND, '      "B.",\n', '      "B.",\n      "New.",\n'));
    expect(changed(BY_HAND, byHand([a, b, c, NEW]))).toBe(withPart(BY_HAND, `"at": "${AT}" }\n`, `"at": "${AT}" },\n      "New."\n`));
  });

  it("writes a changed sentence over where it was, and nothing around it", () => {
    expect(changed(BY_HAND, byHand([a, mine("B, as it is now."), c]))).toBe(withPart(BY_HAND, '"B.",', '"B, as it is now.",'));
    expect(changed(BY_HAND, byHand([agents("A."), b, c]))).toBe(withPart(BY_HAND, '"A.", // first', `{ "text": "A.", "by": "agent", "at": "${AT}" }, // first`));
    expect(changed(BY_HAND, byHand([a, b, mine("C.")]))).toBe(withPart(BY_HAND, `{ "text": "C.", "by": "agent", "at": "${AT}" }`, '"C."'));
  });

  it("leaves a sentence as I wrote it when it says the same", () => {
    const wordy = '{\n  "knowledge": { "knows": [\n    { "text": "  A.  ", "by": "me" },\n    "B."\n  ] }\n}\n';
    expect(reads(wordy)).toEqual(knowing([mine("A."), mine("B.")]));
    expect(changed(wordy, knowing([mine("A."), mine("B, changed.")]))).toBe(withPart(wordy, '"B."', '"B, changed."'));
  });

  it("keeps every comment through a change of everything at once", () => {
    const after: StoredMemories = {
      knowledge: { entries: [NEW, b, mine("Another."), agents("And one more.")] },
      fields: { title: field("title", { task: "Write it.", entries: [mine("First."), HAND.dutch, mine("Last.")] }), state: field("state", { task: "Pick a state." }) },
    };
    const next = changed(BY_HAND, after);
    expect(comments(next)).toEqual(comments(BY_HAND));
    // A sentence that stays keeps its line, with the comment that ends it, also when the ones around it go.
    expect(next).toContain('        "First.",\n        "Titles are in Dutch.", // keep\n        "Last."\n');
    expect(next).toContain('      "New.", // first\n      // about B\n      "B.",\n\n      /* the last */\n      "Another.",\n');
    expect(changed(next, byHand([a, b, c]))).toBe(BY_HAND);
  });

  it("leaves the sentences that stay where they are when others go or come between them", () => {
    const five = '{\n  "knowledge": {\n    "knows": [\n      "A.", // a\n      "B.", // b\n      "C.", // c\n      "D.", // d\n      "E." // e\n    ]\n  }\n}\n';
    const [a5, b5, c5, d5, e5] = ["A.", "B.", "C.", "D.", "E."].map(mine) as [StoredMemoryEntry, StoredMemoryEntry, StoredMemoryEntry, StoredMemoryEntry, StoredMemoryEntry];
    // Two that aren't side by side go: the three between and around them aren't written again.
    expect(changed(five, knowing([a5, c5, e5]))).toBe(withPart(withPart(five, '      "B.", // b\n', ""), '      "D.", // d\n', ""));
    // One goes, one comes, one changes, in three places.
    expect(changed(five, knowing([NEW, a5, b5, mine("C, now."), d5]))).toBe(
      [
        ['"knows": [\n', '"knows": [\n      "New.",\n'],
        ['"C.", // c', '"C, now.", // c'],
        ['      "D.", // d\n      "E." // e\n', '      "D." // d\n'],
      ].reduce((text, [part, instead]) => withPart(text, part ?? "", instead ?? ""), five),
    );
    // One moved to the end: it goes where it was and comes where it is.
    expect(changed(five, knowing([b5, c5, d5, e5, a5]))).toBe(withPart(withPart(five, '      "A.", // a\n', ""), '      "E." // e\n', '      "E.", // e\n      "A."\n'));
  });

  it("empties the general knowledge without taking its part out, or a comment in it", () => {
    const nothing = changed(BY_HAND, { knowledge: null, fields: reads(BY_HAND).fields });
    expect(nothing).toBe(
      withPart(BY_HAND, `      "A.", // first\n      // about B\n      "B.",\n\n      /* the last */\n      { "text": "C.", "by": "agent", "at": "${AT}" }\n`, "      // about B\n\n      /* the last */\n"),
    );
    // The next sentence goes below what's still written there.
    expect(changed(nothing, byHand([NEW]))).toBe(withPart(nothing, "      /* the last */\n", '      /* the last */\n      "New."\n'));
  });

  it("changes what a field follows and leaves every comment", () => {
    const after = (follows: StoredFieldMemory["follows"]): StoredMemories => ({ knowledge: reads(BY_HAND).knowledge, fields: { title: field("title", { follows, entries: [HAND.dutch] }) } });
    const follows = changed(BY_HAND, after(["newTitle"]));
    expect(follows).toBe(withPart(BY_HAND, '    "title": {\n', '    "title": {\n      "follows": ["newTitle"],\n'));
    expect(comments(follows)).toEqual(comments(BY_HAND));
    expect(changed(follows, after(["description", "newTitle"]))).toBe(withPart(follows, '["newTitle"]', '["description","newTitle"]'));
    expect(changed(follows, after(null))).toBe(BY_HAND);
  });

  it("empties a list I wrote by hand to [], and takes it out when it's back to sluis's rules, leaving the comments on lines of their own", () => {
    const rules = FIELD_AGENTS.title.rules.map((text): StoredMemoryEntry => ({ text, by: "sluis", at: null }));
    const emptied = changed(BY_HAND, { knowledge: reads(BY_HAND).knowledge, fields: { title: field("title", { entries: [] }) } });
    expect(reads(emptied).fields.title?.entries).toEqual([]);
    expect(emptied).toContain('    // Titles, as the team writes them.\n    "title": {\n      "keepsInMind": [');
    const asCame = changed(BY_HAND, { knowledge: reads(BY_HAND).knowledge, fields: { title: field("title", { on: false, entries: null }) } });
    expect(asCame).toBe(withPart(BY_HAND, '    "title": {\n      "keepsInMind": [\n        "Titles are in Dutch." // keep\n      ]\n    }', '    "title": {\n      "on": false\n    }'));
    expect(asCame).toContain("// Titles, as the team writes them.");
    // sluis's rules after mine, written by hand: a list of mine, sentence by sentence.
    const more = changed(BY_HAND, { knowledge: reads(BY_HAND).knowledge, fields: { title: field("title", { entries: [HAND.dutch, ...rules] }) } });
    expect(more).toBe(withPart(BY_HAND, '"Titles are in Dutch." // keep\n', `"Titles are in Dutch.", // keep\n${rules.map((rule) => `        { "text": ${JSON.stringify(rule.text)}, "by": "sluis" }`).join(",\n")}\n`));
  });

  it("takes a field out whole, and closes the fields when it was the only one", () => {
    expect(changed(BY_HAND, knowing([a, b, c]))).toBe(
      withPart(BY_HAND, '  "fields": {\n    // Titles, as the team writes them.\n    "title": {\n      "keepsInMind": [\n        "Titles are in Dutch." // keep\n      ]\n    }\n  }', '  "fields": {\n    // Titles, as the team writes them.\n  }'),
    );
    const plain = withPart(BY_HAND, "    // Titles, as the team writes them.\n", "");
    expect(changed(plain, knowing([a, b, c]))).toContain('  "fields": {}\n}\n');
  });

  it("keeps a comma after the last line where I write one", () => {
    const trailing = '{\n  "knowledge": {\n    "knows": [\n      "A.",\n      "B.",\n    ],\n  },\n}\n';
    const more = changed(trailing, knowing([mine("A."), mine("B."), NEW]));
    expect(more).toBe(withPart(trailing, '      "B.",\n', '      "B.",\n      "New.",\n'));
    expect(changed(more, knowing([mine("A."), mine("B.")]))).toBe(trailing);
    expect(changed(trailing, knowing([mine("A.")]))).toBe(withPart(trailing, '      "B.",\n', ""));
  });

  it("keeps tabs and Windows' line ends", () => {
    const windows = BY_HAND.replaceAll("  ", "\t").replaceAll("\n", "\r\n");
    const unixOnly = (text: string) => text.replaceAll("\r\n", "").includes("\n");

    const added = changed(windows, { knowledge: { entries: [a, b, c, NEW] }, fields: { title: field("title", { entries: [HAND.dutch] }), points: field("points", { task: "Estimate.", entries: [mine("Fibonacci.")] }) } });
    expect(unixOnly(added)).toBe(false);
    expect(added).not.toMatch(/^ +\S/m);
    const expected = [
      [`"at": "${AT}" }\r\n`, `"at": "${AT}" },\r\n\t\t\t"New."\r\n`],
      [`\t\t\t]\r\n\t\t}\r\n\t}`, `\t\t\t]\r\n\t\t},\r\n\t\t"points": {\r\n\t\t\t"task": "Estimate.",\r\n\t\t\t"keepsInMind": [\r\n\t\t\t\t"Fibonacci."\r\n\t\t\t]\r\n\t\t}\r\n\t}`],
    ].reduce((text, [part, instead]) => withPart(text, part ?? "", instead ?? ""), windows);
    expect(added).toBe(expected);
    expect(changed(added, byHand([a, b, c]))).toBe(windows);

    const removed = changed(windows, byHand([a, c]));
    expect(removed).toBe(withPart(windows, '\t\t\t"B.",\r\n', ""));
  });

  it("changes a file that isn't written a line each, and it still reads as asked", () => {
    const oneLine = '{"knowledge":{"knows":["A.","B.",{"text":"C.","by":"agent"}]},"fields":{"title":{"keepsInMind":["Dutch."],"on":false}}} // all of it';
    const steps: StoredMemories[] = [
      { knowledge: { entries: [mine("B."), agents("C.", null), NEW] }, fields: { title: field("title", { on: false, entries: [mine("Dutch.")] }) } },
      { knowledge: { entries: [NEW] }, fields: { title: field("title", { task: "Write it.", mayAsk: true }), type: field("type", { task: "Pick a type." }) } },
      { knowledge: null, fields: { type: field("type", { task: "Pick a type.", entries: [mine("Bugs are bugs.")] }) } },
      NO_MEMORIES,
    ];
    let text = oneLine;
    for (const step of steps) {
      text = changed(text, step);
      expect(comments(text)).toEqual(["// all of it"]);
    }
    // Sentences side by side: one goes with its comma and nothing else, so the comment between them stays.
    const sideBySide = '{\n  "knowledge": { "knows": [ "A.", /* then */ "B." ] }\n}\n';
    expect(changed(sideBySide, knowing([mine("B.")]))).toBe('{\n  "knowledge": { "knows": [ /* then */ "B." ] }\n}\n');
    for (const after of [knowing([mine("A.")]), NO_MEMORIES, knowing([NEW, mine("A."), mine("B."), mine("C.")]), knowing([mine("B, now."), NEW])]) {
      expect(comments(changed(sideBySide, after))).toEqual(["/* then */"]);
    }
    const names = '{ "fields": { "title": { "on": false, /* one */ "mayAsk": true, /* two */ "keepsInMind": ["Dutch."] } } }';
    for (const title of [field("title", { on: false }), field("title", { mayAsk: true }), field("title", { entries: [mine("Dutch.")] })]) {
      expect(comments(changed(names, { knowledge: null, fields: { title } }))).toEqual(["/* one */", "/* two */"]);
    }
  });
});

describe("leaving a memory alone", () => {
  const BROKEN_TITLE = `{
  "knowledge": {
    "knows": [
      "A."
    ]
  },
  "fields": {
    "title": {
      // I'm halfway through this one.
      "keepsInMind": "Titles are in Dutch.",
      "on": "no"
    },
    "priority": {
      "task": "Pick one."
    }
  }
}
`;

  it("doesn't touch the lines of a memory that's skipped, whatever is asked of it", () => {
    const read = readMemoriesText(BROKEN_TITLE);
    if (!read.readable) throw new Error("readable");
    expect(read.reading.broken).toEqual(["title"]);
    // What's in use for title is what was read of it before, which the file doesn't say.
    const before = field("title", { entries: [mine("An earlier rule.")] });
    const after: StoredMemories = { knowledge: { entries: [mine("A."), mine("B.")] }, fields: { title: before, priority: field("priority", { task: "Pick one.", on: false }) } };
    const next = changed(BROKEN_TITLE, after, ["title"]);
    expect(next).toBe(withPart(withPart(BROKEN_TITLE, '      "A."\n', '      "A.",\n      "B."\n'), '      "task": "Pick one."\n', '      "task": "Pick one.",\n      "on": false\n'));
    // Nor when the others ask for it to go.
    const gone = changed(BROKEN_TITLE, NO_MEMORIES, ["title"]);
    expect(gone).toContain('    "title": {\n      // I\'m halfway through this one.\n      "keepsInMind": "Titles are in Dutch.",\n      "on": "no"\n    }\n  }');
    expect(gone).not.toContain("priority");
  });

  it("leaves the general knowledge as it's written while that has the mistake", () => {
    const text = '{\n  "knowledge": {\n    "knows": "A." // a list, I know\n  },\n  "fields": {}\n}\n';
    const next = changed(text, { knowledge: { entries: [mine("B.")] }, fields: { title: field("title", { mayAsk: true }) } }, ["knowledge"]);
    expect(next).toBe(withPart(text, '"fields": {}', '"fields": {\n    "title": {\n      "mayAsk": true\n    }\n  }'));
  });

  it("changes nothing when nothing differs", () => {
    for (const text of [NEW_MEMORIES_FILE, BY_HAND, BROKEN_TITLE]) expect(changeMemoriesText(text, reads(text), reads(text))).toBe(text);
  });

  it("refuses to write a field where the fields aren't an object", () => {
    const text = '{\n  "fields": ["title"]\n}\n';
    const write = () => changeMemoriesText(text, NO_MEMORIES, { knowledge: null, fields: { title: field("title", { mayAsk: true }) } });
    expect(write).toThrow(MemoriesFileError);
    expect(write).toThrow('"fields" in memories.jsonc isn\'t an object, so there\'s nowhere to write this. Nothing was saved: make it one in the file first, between { and }.');
    // The general knowledge doesn't go there, so it's written.
    expect(changed(text, knowing([mine("A.")]), ["title"])).toBe('{\n  "knowledge": {\n    "knows": [\n      "A."\n    ]\n  },\n  "fields": ["title"]\n}\n');
  });
});

describe("from any memories to any other", () => {
  const STATES: StoredMemories[] = [
    NO_MEMORIES,
    knowing([mine("A.")]),
    knowing([mine("A."), agents("B."), mine("C.")]),
    { knowledge: { entries: [agents("B."), mine("D."), mine("A.")] }, fields: { title: field("title", { mayAsk: true, entries: [mine("Dutch."), mine("Short.")] }) } },
    { knowledge: null, fields: { title: field("title", { on: false }), description: field("description", { task: "Describe it.", entries: [agents("With steps.", null)] }), endDate: field("endDate", { task: "Pick a date." }) } },
    { knowledge: { entries: [agents("Without a moment.", null)] }, fields: { description: field("description", { task: "Describe it.", mayAsk: true, entries: [mine("First."), agents("With steps.", null)] }), points: field("points", { task: "Estimate.", on: false, entries: [mine("Fibonacci.")] }) } },
    { knowledge: null, fields: { title: field("title", { follows: ["newTitle"], entries: [mine("Dutch.")] }), newTitle: field("newTitle", { mayAsk: true, entries: [mine("A verb first.")] }), newDescription: field("newDescription", { follows: [] }) } },
    { knowledge: null, fields: { newDescription: field("newDescription", { task: "Describe it.", follows: ["title", "description"], entries: [mine("Steps.")] }) } },
    { knowledge: null, fields: { title: field("title", { entries: [] }), description: field("description", { on: false, entries: [{ text: FIELD_AGENTS.description.rules[0]!, by: "sluis", at: null }, mine("Dutch.")] }), newDescription: field("newDescription", { entries: [] }) } },
  ];
  const STARTS: Record<string, string> = {
    "a file sluis made": NEW_MEMORIES_FILE,
    "a file written by hand": BY_HAND,
    "tabs and Windows' line ends": BY_HAND.replaceAll("  ", "\t").replaceAll("\n", "\r\n"),
    "one line": '{"knowledge":{"knows":[]},"fields":{}}',
    "nothing": "",
  };

  for (const [name, start] of Object.entries(STARTS)) {
    it(`reads as asked after every change, in ${name}`, () => {
      for (const from of STATES) {
        const text = changed(start, from);
        for (const to of STATES) {
          const next = changed(text, to);
          // And a comment on a line of its own is never lost on the way.
          for (const comment of comments(start).filter((one) => !["// first", "// keep"].includes(one))) expect(next, comment).toContain(comment);
        }
      }
    });
  }
});
