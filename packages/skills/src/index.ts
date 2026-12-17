/**
 * The skills folder (PLAN.md M29): `skills/` in the data folder, a folder a skill, each with a
 * SKILL.md. The store that reads and writes it is store.ts, over a file's text in file.ts. What
 * a skill is, and the rules for a change to one, are core's (skills.ts). Never imported by the
 * agent, its tools, the worker's jobs or the agent's port (CLAUDE.md, hard rule 8).
 */
export * from "./store";
