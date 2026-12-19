/**
 * Reset, on the settings page (PLAN.md milestone 26, "Reset", made simpler in M37): what the
 * desktop app can clear to start over, and the words the page and the api use for each part.
 * One part for each kind of data in the database, and one for each of the files settings.jsonc,
 * variables.jsonc and memories.jsonc and the skills folder; none takes another along. The database's side is
 * packages/db/src/reset.ts; the desktop app runs it as it starts again, before anything else
 * opens (apps/desktop/src/desktop.ts). A factory reset is all of it and the data folder made new.
 * Nothing in a reset changes Jira or Azure DevOps.
 */
import { z } from "zod";

/** What can be reset on its own, in the page's order. This window's own choices are the page's alone. */
export const RESET_PARTS = ["items", "drafts", "duplicates", "chats", "terminals", "jobs", "secrets", "settings", "variables", "memories", "skills"] as const;
/** A part this sluis doesn't know, such as Connections or New keys from before M37: their lines are settings.jsonc's now, and new keys come with Secrets. */
export const UNKNOWN_RESET_PART = "That isn't a part of Reset this sluis knows. Reload Settings and pick again.";
const resetPartSchema = z.enum(RESET_PARTS, { error: UNKNOWN_RESET_PART });
export type ResetPart = z.infer<typeof resetPartSchema>;

/** Where a part is kept: the page lists the database's first, then the files in the data folder. */
export type ResetPlace = "database" | "files";

export const RESET_PART_WORDS: Record<ResetPart, { label: string; description: string; place: ResetPlace }> = {
  items: { label: "Work items", description: "Everything read from your tools. Read again when sluis starts, while a tool is connected.", place: "database" },
  drafts: { label: "Drafts and changes", description: "Drafts that wait, their files, applied changes, and links kept only in sluis.", place: "database" },
  duplicates: { label: "Duplicates", description: "The pairs found, the judge's verdicts and your decisions.", place: "database" },
  chats: { label: "Chats", description: "Your conversations with the agent, and its calls to MCP servers.", place: "database" },
  terminals: { label: "Terminals", description: "The list of terminals, and what was tested of their clusters.", place: "database" },
  jobs: { label: "Job history", description: "How each background job's runs went.", place: "database" },
  secrets: { label: "Secrets", description: "Every token and key you saved, and new keys to seal the next ones.", place: "database" },
  settings: { label: "settings.jsonc", description: "Every setting back to its default. A copy of the file stays beside it.", place: "files" },
  variables: { label: "variables.jsonc", description: "Your own variables. A setting that names one has no value for it then.", place: "files" },
  memories: { label: "memories.jsonc", description: "The general knowledge and each field's memory, as sluis came with them.", place: "files" },
  skills: { label: "Skills", description: "The skills folder, with your own skills too.", place: "files" },
};

/** What settings.jsonc is kept as beside the folder's new one, after a reset of the settings: one copy, of the last time. */
export const RESET_SETTINGS_COPY_FILE = "settings-before-reset.jsonc";

/**
 * What POST /api/reset takes: chosen parts, or a factory reset, which is everything with the
 * data folder made new, as on the app's first start.
 */
export const resetRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("factory") }),
  z.object({
    kind: z.literal("parts"),
    parts: z
      .array(resetPartSchema)
      .min(1, "Pick at least one thing to reset.")
      .transform((parts) => RESET_PARTS.filter((part) => parts.includes(part))),
  }),
]);
export type ResetRequest = z.infer<typeof resetRequestSchema>;

/**
 * What GET /api/reset and POST /api/reset answer: which run of sluis this is. A reset ends it and
 * starts another, and the page waits until a different run answers.
 */
export const resetStatusSchema = z.object({ run: z.string().min(1) });
export type ResetStatus = z.infer<typeof resetStatusSchema>;
