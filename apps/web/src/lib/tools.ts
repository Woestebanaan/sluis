/** How each tool looks and what it calls things, everywhere in the app. */
import { LABELS_WORD, SPRINT_WORD, STATE_WORD, type Source } from "@planner/core";

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** A field's name as the item's tool has it: "Status" in Jira and "State" in Azure DevOps, "Sprint" and "Iteration", "Labels" and "Tags". */
export const stateLabel = (system: Source) => capital(STATE_WORD[system]);
export const sprintLabel = (system: Source) => capital(SPRINT_WORD[system]);
export const noSprintLabel = (system: Source) => `No ${SPRINT_WORD[system]}`;
export const labelsLabel = (system: Source) => capital(LABELS_WORD[system].many);
