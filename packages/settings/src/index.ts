/**
 * settings.jsonc in the data folder (PLAN.md milestone 28): the store that reads, watches and
 * writes it, and variables.jsonc beside it with what it knows of this machine (M38), since a
 * setting's line may name a variable. The list of settings itself, their layers and the file's schema are core's
 * (packages/core/src/settings-list.ts), so the page has them too.
 */
// The file's text as its lines, for whoever has the text and no store: a test, the browser tests' server.
export { readSettingsText } from "./file";
export * from "./store";
export { VariablesFileError, type VariablesChange } from "./variables-store";
