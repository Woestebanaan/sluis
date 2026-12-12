import { describe, expect, it } from "vitest";
import { changeFieldMemory, FIELD_AGENTS, type StoredFieldMemory } from "./field-agents";
import { applyMemoryOp, memoryOpPreview, memoryOpWords, memoryProposalRequestSchema, resolveMemoryProposal, type MemoryOp } from "./memory-changes";

const NOW = new Date("2026-12-12T09:00:00Z");
let ids = 0;
const newId = () => `mem_${(ids += 1)}`;

/** The title's memory with these things kept in mind, by me. */
function titleWith(...texts: string[]): StoredFieldMemory {
  const made = changeFieldMemory("title", null, { entries: texts.map((text) => ({ text })) }, "me", NOW, newId);
  if ("problem" in made) throw new Error(made.problem);
  return made.stored;
}
const opOf = (resolved: ReturnType<typeof resolveMemoryProposal>): MemoryOp => {
  if ("problem" in resolved) throw new Error(resolved.problem);
  return resolved.op;
};
const storedOf = (applied: ReturnType<typeof applyMemoryOp>) => {
  if ("problem" in applied) throw new Error(applied.problem);
  return applied.stored;
};

describe("what the agent asks for", () => {
  it("takes an action with its text, a number, a reason and the conversation, and nothing else", () => {
    expect(memoryProposalRequestSchema.parse({ action: "add", text: "  Titles are in Dutch. ", reason: "You said so.", threadId: "chat_1" })).toEqual({ action: "add", text: "Titles are in Dutch.", reason: "You said so.", threadId: "chat_1" });
    expect(memoryProposalRequestSchema.safeParse({ action: "show" }).success).toBe(false);
    expect(memoryProposalRequestSchema.safeParse({ action: "remove", entry: 0 }).success).toBe(false);
    expect(memoryProposalRequestSchema.safeParse({ action: "add", text: "x", by: "me" }).success).toBe(false);
  });
});

describe("the change a request comes to", () => {
  it("adds a sentence, to a memory as sluis came with it too", () => {
    expect(resolveMemoryProposal("title", null, { action: "add", text: "Titles are in Dutch." })).toEqual({ op: { op: "add", text: "Titles are in Dutch." } });
  });

  it("names what it changes or removes by its number, and keeps the id and the words it had", () => {
    const stored = titleWith("Titles are in Dutch.", "A bug's title starts with its component.");
    const second = stored.entries[1]!;
    expect(resolveMemoryProposal("title", stored, { action: "remove", entry: 2 })).toEqual({ op: { op: "remove", entryId: second.id, was: second.text } });
    expect(resolveMemoryProposal("title", stored, { action: "change", entry: 1, text: "Titles are in English." })).toEqual({
      op: { op: "change", entryId: stored.entries[0]!.id, was: "Titles are in Dutch.", text: "Titles are in English." },
    });
  });

  it("says what's missing or wrong in words the model can act on", () => {
    const stored = titleWith("Titles are in Dutch.");
    const problem = (field: Parameters<typeof resolveMemoryProposal>[0], memory: StoredFieldMemory | null, request: Parameters<typeof resolveMemoryProposal>[2]) => {
      const resolved = resolveMemoryProposal(field, memory, request);
      return "problem" in resolved ? resolved.problem : "no problem";
    };
    expect(problem("title", stored, { action: "remove" })).toMatch(/Say which one, by its number: call remember with action show for title/);
    expect(problem("title", stored, { action: "remove", entry: 3 })).toBe("Title's agent keeps one thing in mind; there's no number 3. Call remember with action show to see them.");
    expect(problem("title", null, { action: "change", entry: 1, text: "x" })).toMatch(/keeps nothing in mind; there's no number 1/);
    expect(problem("title", stored, { action: "change", entry: 1 })).toBe("Give the sentence as it should be as text.");
    expect(problem("title", stored, { action: "change", entry: 1, text: "Titles are in Dutch." })).toMatch(/Number 1 says that already/);
    expect(problem("title", stored, { action: "add" })).toBe("Give the sentence to keep in mind as text.");
    expect(problem("title", stored, { action: "add", text: "a".repeat(301) })).toMatch(/at most 300 characters; this is 301/);
    expect(problem("title", stored, { action: "set_task" })).toBe("Give the whole task as text.");
    expect(problem("title", stored, { action: "set_task", text: FIELD_AGENTS.title.task })).toBe("That is Title's task already.");
    expect(problem("title", stored, { action: "switch_on" })).toBe("Title's agent is on already.");
    expect(problem("title", null, { action: "forget" })).toBe("Title's memory is as sluis came with it: there's nothing to reset.");
    // A field without a memory: its task comes first.
    expect(problem("priority", null, { action: "add", text: "A security bug is at least High." })).toMatch(/Priority has no agent yet. Propose its task first: action set_task/);
    expect(problem("priority", null, { action: "switch_off" })).toMatch(/has no agent yet/);
    expect(problem("priority", null, { action: "forget" })).toBe("Priority has no memory to remove.");
    expect(resolveMemoryProposal("priority", null, { action: "set_task", text: "Say how urgent." })).toEqual({ op: { op: "task", task: "Say how urgent." } });
  });
});

describe("a change in words, and what it was and becomes", () => {
  const stored = titleWith("Titles are in Dutch.");
  const entry = stored.entries[0]!;
  it.each([
    [{ op: "add", text: "No abbreviations." }, 'Keep in mind for Title: "No abbreviations."', null, "No abbreviations."],
    [{ op: "change", entryId: entry.id, was: entry.text, text: "Titles are in English." }, 'Change what Title\'s agent keeps in mind: "Titles are in Dutch." becomes "Titles are in English."', "Titles are in Dutch.", "Titles are in English."],
    [{ op: "remove", entryId: entry.id, was: entry.text }, 'No longer keep in mind for Title: "Titles are in Dutch."', "Titles are in Dutch.", null],
    [{ op: "task", task: "Write a title." }, "A new task for Title's agent", FIELD_AGENTS.title.task, "Write a title."],
    [{ op: "switch", on: false }, "Switch Title's agent off", "On", "Off"],
    [{ op: "forget" }, "Reset Title's memory to how sluis came with it", `${FIELD_AGENTS.title.task}\n- Titles are in Dutch.`, FIELD_AGENTS.title.task],
  ] as const)("%o", (op, words, was, becomes) => {
    expect(memoryOpWords("title", op)).toBe(words);
    expect(memoryOpPreview("title", stored, op)).toEqual({ was, becomes });
  });

  it("removes a memory I defined, and defines one from nothing", () => {
    expect(memoryOpWords("priority", { op: "forget" })).toBe("Remove Priority's memory");
    expect(memoryOpPreview("priority", null, { op: "task", task: "Say how urgent." })).toEqual({ was: null, becomes: "Say how urgent." });
  });
});

describe("a kept change, made at my click", () => {
  it("adds as the agent's, and leaves what I wrote as mine", () => {
    const stored = titleWith("Titles are in Dutch.");
    const next = storedOf(applyMemoryOp("title", stored, { op: "add", text: "No abbreviations." }, "agent", new Date("2026-12-13T10:00:00Z"), newId));
    expect(next?.entries).toEqual([stored.entries[0], { id: expect.any(String), text: "No abbreviations.", by: "agent", at: "2026-12-13T10:00:00.000Z" }]);
    expect(next?.changedBy).toBe("agent");
  });

  it("changes and removes the entry that was shown, by its id", () => {
    const stored = titleWith("Titles are in Dutch.", "A bug's title starts with its component.");
    const [first, second] = stored.entries;
    const changed = storedOf(applyMemoryOp("title", stored, opOf(resolveMemoryProposal("title", stored, { action: "change", entry: 1, text: "Titles are in English." })), "agent", NOW, newId));
    expect(changed?.entries).toEqual([{ id: first!.id, text: "Titles are in English.", by: "agent", at: NOW.toISOString() }, second]);
    const removed = storedOf(applyMemoryOp("title", stored, opOf(resolveMemoryProposal("title", stored, { action: "remove", entry: 2 })), "agent", NOW, newId));
    expect(removed?.entries).toEqual([first]);
  });

  it("refuses when the memory moved since it was proposed: nothing else is touched in its place", () => {
    const stored = titleWith("Titles are in Dutch.", "A bug's title starts with its component.");
    const remove = opOf(resolveMemoryProposal("title", stored, { action: "remove", entry: 1 }));
    // I removed it myself meanwhile, so the second is the first now.
    const meanwhile = storedOf(applyMemoryOp("title", stored, remove, "me", NOW, newId))!;
    expect(applyMemoryOp("title", meanwhile, remove, "agent", NOW, newId)).toEqual({ problem: "What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again." });
    // Or I reworded it.
    const reworded = { ...stored, entries: [{ ...stored.entries[0]!, text: "Titles are in Dutch, always." }, stored.entries[1]!] };
    expect(applyMemoryOp("title", reworded, remove, "agent", NOW, newId)).toMatchObject({ problem: expect.stringMatching(/changed since this was proposed/) });
  });

  it("goes through the memory's own rules: nothing twice, no token, and what fits", () => {
    const stored = titleWith("Titles are in Dutch.");
    expect(applyMemoryOp("title", stored, { op: "add", text: "titles are in dutch." }, "agent", NOW, newId)).toMatchObject({ problem: expect.stringMatching(/is there twice/) });
    // Made up for this test: it opens nothing.
    expect(applyMemoryOp("title", stored, { op: "add", text: `Use ghp_${"a1B2".repeat(9)} for Jira.` }, "agent", NOW, newId)).toMatchObject({ problem: expect.stringMatching(/Secrets/) });
    const full = titleWith("a".repeat(300), "b".repeat(300), "c".repeat(300));
    expect(applyMemoryOp("title", full, { op: "add", text: "d".repeat(200) }, "agent", NOW, newId)).toMatchObject({ problem: expect.stringMatching(/1,000 fit/) });
  });

  it("sets a task, switches, and forgets", () => {
    const stored = titleWith("Titles are in Dutch.");
    expect(storedOf(applyMemoryOp("title", stored, { op: "task", task: "Write a title." }, "agent", NOW, newId))).toMatchObject({ task: "Write a title.", entries: stored.entries, changedBy: "agent" });
    expect(storedOf(applyMemoryOp("title", stored, { op: "switch", on: false }, "agent", NOW, newId))).toMatchObject({ on: false, entries: stored.entries });
    expect(storedOf(applyMemoryOp("title", stored, { op: "forget" }, "agent", NOW, newId))).toBeNull();
    // A field without a memory gets one from its task.
    expect(storedOf(applyMemoryOp("priority", null, { op: "task", task: "Say how urgent." }, "agent", NOW, newId))).toMatchObject({ field: "priority", task: "Say how urgent.", on: true, entries: [], changedBy: "agent" });
    expect(applyMemoryOp("priority", null, { op: "add", text: "A security bug is at least High." }, "agent", NOW, newId)).toMatchObject({ problem: expect.stringMatching(/no agent yet/) });
  });
});
