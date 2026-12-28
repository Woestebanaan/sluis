/**
 * Each worker job's icon (lib/jobs.ts has their words): the sync's arrows for the sync of changes,
 * the same with a small moon for the nightly full sync and a small sun for the daily check, and
 * an icon of its own for each job that follows a sync or runs when asked. The activity uses them
 * to say which job found a change.
 */
import type { JobKey, VersionJob } from "@planner/core";
import { BellRing, BrainCircuit, ClipboardCheck, ListChecks, RefreshCw, ScanSearch, SquareKanban, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

const PLAIN: Partial<Record<JobKey, LucideIcon>> = {
  placements: SquareKanban,
  reconcile: ClipboardCheck,
  embeddings: BrainCircuit,
  scanItem: ScanSearch,
  scanAll: ListChecks,
  notify: BellRing,
};

/** A crescent, filled: lucide's moon at half its size. 12 by 12. */
function Moon() {
  return <path d="M6 1.5a3 3 0 0 0 4.5 4.5 4.5 4.5 0 1 1-4.5-4.5Z" fill="currentColor" />;
}

/** A sun: a disc and eight short rays. 12 by 12. */
function Sun() {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <>
      <circle cx="6" cy="6" r="2.1" fill="currentColor" />
      {rays.map((angle) => (
        <line key={angle} x1="6" y1="1.4" x2="6" y2="2.6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" transform={`rotate(${angle} 6 6)`} />
      ))}
    </>
  );
}

/** The sync's arrows with a small sign at the top right, on a disc in the colour behind the icon, so the sign stands apart from the arrows. */
function WithSign({ sign }: { sign: ReactNode }) {
  return (
    <span className="relative inline-flex">
      <RefreshCw aria-hidden />
      <svg viewBox="0 0 12 12" aria-hidden className="pointer-events-none absolute -top-1.5 -right-1.5 size-[0.7rem]">
        <circle cx="6" cy="6" r="6" className="fill-muted" />
        {sign}
      </svg>
    </span>
  );
}

export function JobIcon({ job }: { job: JobKey }) {
  if (job === "full") return <WithSign sign={<Moon />} />;
  if (job === "notifyDaily") return <WithSign sign={<Sun />} />;
  const Icon = PLAIN[job] ?? RefreshCw;
  return <Icon aria-hidden />;
}

/** The icon of the job that stored a version: the sync of changes, the nightly full sync, or the sync's own after a change from here. */
export function VersionJobIcon({ job }: { job: VersionJob | undefined }) {
  return <JobIcon job={job === "full" ? "full" : "poll"} />;
}
