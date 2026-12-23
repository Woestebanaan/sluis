/**
 * The worker's jobs in the words the settings page and the activity use (PLAN.md section 12):
 * each one's name, what it does and when it runs. The icons are in components/job-icon.tsx.
 */
import { JOB_NAMES, type JobKey, type JobSchedules, type JobStatus, type VersionJob } from "@planner/core";

export interface JobWords {
  name: string;
  /** What it does, in a sentence. */
  does: string;
}

export const JOB_WORDS: Record<JobKey, JobWords> = {
  poll: { name: JOB_NAMES.poll, does: "Reads what changed in Jira, Azure DevOps and GitHub since the last read." },
  full: {
    name: JOB_NAMES.full,
    does: "Reads everything again: marks what's gone from the tools as removed, forgets work that finished long ago, and refreshes boards, sprints, people and types.",
  },
  notifyDaily: { name: JOB_NAMES.notifyDaily, does: "Looks for tokens that run out within a week, to warn you." },
  placements: { name: JOB_NAMES.placements, does: "Works out where each card sits on the boards, and counts the tags in use." },
  reconcile: { name: JOB_NAMES.reconcile, does: "Marks drafts that were already done in the tools, or that went out of date." },
  embeddings: { name: JOB_NAMES.embeddings, does: "Embeds open items that are new or changed, so a scan can find duplicates by meaning." },
  scanItem: { name: JOB_NAMES.scanItem, does: "Compares one item with every open item, and lets the judge look at the closest." },
  scanAll: {
    name: JOB_NAMES.scanAll,
    does: "Scans each open item for duplicates in turn, as Scan for duplicates does, the judge included: about 7 seconds an item, so hours for a big project. An item whose closest haven't changed keeps its verdicts, which is quick.",
  },
  notify: { name: JOB_NAMES.notify, does: "Shows what sluis tells you as your system's own notification, if Settings, Notifications has its kind on." },
};

/**
 * How the embeddings are doing, for where their model is set (Settings, AI): being made now, or
 * why the last run failed. Quiet while duplicate detection is off or no model is named: the job
 * has nothing to make then, and what an earlier run said was about other settings.
 */
export type EmbeddingsState = { state: "quiet" } | { state: "working" } | { state: "failed"; problem: string };

export function embeddingsState(job: Pick<JobStatus, "running" | "queued" | "last"> | undefined, uses: { on: boolean; model: string }): EmbeddingsState {
  if (!job || !uses.on || !uses.model) return { state: "quiet" };
  if (job.running || job.queued > 0) return { state: "working" };
  if (job.last?.outcome === "failed") return { state: "failed", problem: job.last.problem ?? "sluis's log says why." };
  return { state: "quiet" };
}

/** When a job runs that isn't on a clock. */
export const JOB_TRIGGERS: Partial<Record<JobKey, string>> = {
  placements: "After a sync that changed something.",
  reconcile: "After the board places.",
  embeddings: "After the board places, when sluis starts, and when you change the embeddings model.",
  scanItem: "When you click Scan for duplicates on an item, or the agent asks.",
  scanAll: "When you click Run now. A scan you start on an item goes first, and it goes on after sluis quits from where it was.",
  notify: "When a sync spots something for you, after an agent's answer you didn't see, after the daily check, and when you send a test.",
};

/** "Every 2 minutes", "Every night at 03:17", "Every day at 09:00", or "Off". */
export function scheduleWords(key: keyof JobSchedules, schedules: JobSchedules): string {
  if (key === "poll") {
    const { on, everyMinutes } = schedules.poll;
    if (!on) return "Off";
    return everyMinutes === 1 ? "Every minute" : everyMinutes === 60 ? "Every hour" : `Every ${everyMinutes} minutes`;
  }
  const { on, at } = schedules[key];
  if (!on) return "Off";
  return key === "full" ? `Every night at ${at}` : `Every day at ${at}`;
}

/** How the activity says which job found a change in the tool. */
export const VERSION_JOB_WORDS: Record<VersionJob, string> = {
  poll: "Found by the sync of changes",
  full: "Found by the nightly full sync",
  apply: "Read back after a change made here",
};
