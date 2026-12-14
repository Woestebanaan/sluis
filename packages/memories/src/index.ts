/**
 * memories.jsonc in the data folder (PLAN.md M30, "Where they're kept"): the store that reads,
 * watches and writes it (store.ts, over the file's text in file.ts), and reading and changing
 * one memory through it (memories.ts). What a memory is, the file's shape, its schema and the
 * words a new file starts with are core's (field-agents.ts, knowledge.ts, memories-file.ts), so
 * the page has them too.
 */
// A change the file wouldn't take: core's, so whoever only has a MemoriesAccess can tell it too.
export { MemoriesFileError } from "@planner/core";
export * from "./memories";
export * from "./store";
