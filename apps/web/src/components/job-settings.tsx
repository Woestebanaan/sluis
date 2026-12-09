/**
 * The worker's jobs on the settings page (PLAN.md section 12): each with its icon
 * (job-icon.tsx), what it does, when it runs, whether it runs now or waits, how its last run went
 * and when it runs next, and Run now for the ones I can start. The three on a clock can be changed
 * and saved: how often the sync reads what changed, and the times of the nightly full sync and the
 * daily check, in the time zone the worker uses. Every job only reads from the tools.
 */
import { SYNC_EVERY_MINUTES, isRunnableJob, type JobKey, type JobSchedules, type JobStatus, type JobsOverview, type ScheduledJob, type SyncEveryMinutes } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { JobIcon } from "@/components/job-icon";
import { Problem } from "@/components/item-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { dateTime, dayKey, errorMessage, timeAgo, timeOfDay } from "@/lib/format";
import { JOB_TRIGGERS, JOB_WORDS, scheduleWords } from "@/lib/jobs";
import { queryKeys, useJobs } from "@/lib/queries";

const AFTER_A_SYNC: JobKey[] = ["placements", "reconcile", "embeddings"];
const WHEN_ASKED: JobKey[] = ["scanItem", "notify"];

/** Keeps "3 min ago" honest: every second while something runs, so its time counts up, and every half minute otherwise. */
function useNow(busy: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), busy ? 1_000 : 30_000);
    return () => clearInterval(timer);
  }, [busy]);
  return now;
}

/** "under a second", "12 s", "1 min 34 s", "2 hours 3 min". */
function durationWords(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 1) return "under a second";
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"}${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** "in 2 min", "today at 03:17", "tomorrow at 09:00", or the date. */
function nextWords(iso: string, now: number): string {
  const ahead = Date.parse(iso) - now;
  if (ahead < 60_000) return "within a minute";
  if (ahead < 60 * 60_000) return `in ${Math.ceil(ahead / 60_000)} min`;
  const today = new Date(now);
  const tomorrow = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime());
  if (dayKey(iso) === dayKey(now)) return `today at ${timeOfDay(iso)}`;
  if (dayKey(iso) === tomorrow) return `tomorrow at ${timeOfDay(iso)}`;
  return dateTime(iso);
}

/** How the job is doing: running, waiting, or how its last run went; and when it runs next. */
function JobState({ status, now }: { status: JobStatus | undefined; now: number }) {
  if (!status) return null;
  const { running, queued, last, next } = status;
  const lines: ReactNode[] = [];
  if (running) {
    lines.push(
      <span key="running" className="flex items-center gap-1.5 text-foreground">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Running since {timeOfDay(running.since)}, for {durationWords(now - Date.parse(running.since))}
      </span>,
    );
  } else if (queued > 0) {
    lines.push(<span key="queued">Waiting for the worker to pick it up.</span>);
  }
  if (last) {
    const ago = <time dateTime={last.finishedAt} title={dateTime(last.finishedAt)}>{timeAgo(last.finishedAt, now)}</time>;
    const took = durationWords(Date.parse(last.finishedAt) - Date.parse(last.startedAt));
    lines.push(
      last.outcome === "succeeded" ? (
        <span key="last">
          Last run {ago}, took {took}
          {last.summary ? `: ${last.summary}` : "."}
        </span>
      ) : last.outcome === "failed" ? (
        <span key="last" className="text-destructive">
          Last run failed {ago}: {last.problem ?? "the worker's log says why."}
        </span>
      ) : (
        <span key="last">Last run stopped with the worker {ago}. It runs again on its own.</span>
      ),
    );
  } else if (!running) {
    lines.push(<span key="never">No run recorded yet.</span>);
  }
  if (next && !running) lines.push(<span key="next">Next run {nextWords(next, now)}.</span>);
  return <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">{lines}</div>;
}

function RunNow({ job, disabled, note }: { job: JobKey; disabled: boolean; note?: string | undefined }) {
  const client = useQueryClient();
  const run = useMutation({
    mutationFn: () => (isRunnableJob(job) ? api.runJob(job) : Promise.reject(new Error("This job can't be started from here."))),
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }),
  });
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="outline" disabled={disabled || run.isPending} title={note} onClick={() => run.mutate()} aria-label={`Run ${JOB_WORDS[job].name} now`}>
        <Play />
        Run now
      </Button>
      {run.isError && <Problem text={errorMessage(run.error)} />}
    </div>
  );
}

/** One job. `blocked` says why Run now can't be used here, such as no connection to the job queue. */
function JobRow({ job, status, now, schedule, runnable, blocked }: { job: JobKey; status: JobStatus | undefined; now: number; schedule: ReactNode; runnable: boolean; blocked?: string | undefined }) {
  const words = JOB_WORDS[job];
  const busy = Boolean(status?.running) || (status?.queued ?? 0) > 0;
  return (
    <Item role="listitem" variant="outline" size="sm" className="items-start" data-job={job}>
      <ItemMedia variant="icon">
        <JobIcon job={job} />
      </ItemMedia>
      <ItemContent className="min-w-48 gap-1.5">
        <ItemTitle>
          {words.name}
          {status?.running ? <Badge>Running</Badge> : (status?.queued ?? 0) > 0 ? <Badge variant="outline">Waiting</Badge> : null}
        </ItemTitle>
        <ItemDescription className="text-xs">{words.does}</ItemDescription>
        {schedule}
        <JobState status={status} now={now} />
      </ItemContent>
      {runnable && (
        <ItemActions>
          <RunNow job={job} disabled={busy || blocked !== undefined} note={blocked} />
        </ItemActions>
      )}
    </Item>
  );
}

/** A switch and what goes with it: how often, or at what time. */
function ScheduleControls({ job, schedules, onChange, timeZone }: { job: ScheduledJob; schedules: JobSchedules; onChange: (next: JobSchedules) => void; timeZone: string }) {
  const id = useId();
  const part = schedules[job];
  const label = job === "poll" ? "Sync changes" : JOB_WORDS[job].name;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <span className="flex items-center gap-2">
        <Switch id={`${id}-on`} checked={part.on} onCheckedChange={(on) => onChange({ ...schedules, [job]: { ...part, on } })} aria-label={`${label} on a schedule`} />
        <label htmlFor={`${id}-on`} className="text-xs text-muted-foreground">
          {part.on ? "On" : "Off"}
        </label>
      </span>
      {job === "poll" ? (
        <Select
          value={String(schedules.poll.everyMinutes)}
          disabled={!schedules.poll.on}
          onValueChange={(value) => onChange({ ...schedules, poll: { ...schedules.poll, everyMinutes: Number(value) as SyncEveryMinutes } })}
        >
          <SelectTrigger size="sm" className="w-44" aria-label="How often the sync reads what changed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SYNC_EVERY_MINUTES.map((minutes) => (
              <SelectItem key={minutes} value={String(minutes)}>
                {scheduleWords("poll", { ...schedules, poll: { on: true, everyMinutes: minutes } })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className="flex items-center gap-2">
          <label htmlFor={`${id}-at`} className="text-xs text-muted-foreground">
            {job === "full" ? "Every night at" : "Every day at"}
          </label>
          <Input
            id={`${id}-at`}
            type="time"
            required
            className="h-8 w-32"
            disabled={!schedules[job].on}
            value={schedules[job].at}
            onChange={(event) => {
              if (/^\d\d:\d\d$/.test(event.target.value)) onChange({ ...schedules, [job]: { ...schedules[job], at: event.target.value } });
            }}
          />
          <span className="text-xs text-muted-foreground">{timeZone}</span>
        </span>
      )}
    </div>
  );
}

const sameSchedules = (a: JobSchedules, b: JobSchedules) => JSON.stringify(a) === JSON.stringify(b);

function Scheduled({ overview, now }: { overview: JobsOverview; now: number }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(overview.schedules);
  const changed = !sameSchedules(draft, overview.schedules);
  const save = useMutation({
    mutationFn: api.saveJobSchedules,
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }),
  });
  // Saved elsewhere, or saved here and read back: the form follows, unless I'm changing it.
  const [seen, setSeen] = useState(overview.schedules);
  if (!sameSchedules(seen, overview.schedules)) {
    setSeen(overview.schedules);
    if (!changed || save.isSuccess) setDraft(overview.schedules);
  }
  const status = (job: JobKey) => overview.jobs.find((entry) => entry.key === job);

  return (
    <section aria-label="On a schedule" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">On a schedule</h3>
      <ItemGroup role="list" className="gap-2">
        {(["poll", "full", "notifyDaily"] as const).map((job) => (
          <JobRow
            key={job}
            job={job}
            status={status(job)}
            now={now}
            runnable
            blocked={overview.connected ? undefined : NOT_CONNECTED}
            schedule={<ScheduleControls job={job} schedules={draft} onChange={setDraft} timeZone={overview.timeZone} />}
          />
        ))}
      </ItemGroup>
      {(changed || save.isError) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {save.isError && <Problem text={errorMessage(save.error)} />}
          {changed && <span className="mr-auto text-xs text-muted-foreground">Not saved yet. The worker starts the jobs at the new times once you save.</span>}
          <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setDraft(overview.schedules)}>
            Cancel
          </Button>
          <Button size="sm" disabled={!changed || save.isPending} onClick={() => save.mutate(draft)}>
            {save.isPending ? "Saving…" : "Save schedule"}
          </Button>
        </div>
      )}
    </section>
  );
}

const NOT_CONNECTED = "The api can't reach the worker's job queue right now, so nothing can be started.";

function Group({ title, jobs, overview, now }: { title: string; jobs: JobKey[]; overview: JobsOverview; now: number }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <ItemGroup role="list" className="gap-2">
        {jobs.map((job) => {
          const off = (job === "embeddings" || job === "scanItem") && !overview.duplicates ? "Duplicate detection is off. It's turned on under AI." : undefined;
          return (
            <JobRow
              key={job}
              job={job}
              status={overview.jobs.find((entry) => entry.key === job)}
              now={now}
              runnable={isRunnableJob(job)}
              blocked={off ?? (overview.connected ? undefined : NOT_CONNECTED)}
              schedule={<p className="text-xs">{off ?? JOB_TRIGGERS[job]}</p>}
            />
          );
        })}
      </ItemGroup>
    </section>
  );
}

export function JobSettings() {
  const jobs = useJobs();
  const overview = jobs.data;
  const now = useNow(overview?.jobs.some((job) => job.running) ?? false);
  if (!overview) {
    if (jobs.isError) return <Problem text={errorMessage(jobs.error, "Couldn't read the jobs.")} />;
    return <Skeleton className="h-60" aria-label="Loading the jobs" />;
  }
  return (
    <div className="flex flex-col gap-6">
      {!overview.connected && <Problem text={`${NOT_CONNECTED} Check that the worker runs.`} />}
      <Scheduled overview={overview} now={now} />
      <Group title="After a sync" jobs={AFTER_A_SYNC} overview={overview} now={now} />
      <Group title="When asked" jobs={WHEN_ASKED} overview={overview} now={now} />
    </div>
  );
}
