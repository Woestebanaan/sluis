/**
 * The worker's jobs on the settings page (PLAN.md section 12, and milestone 28): each with its
 * icon (job-icon.tsx), what it does, when it runs, whether it runs now or waits, how its last
 * run went and when it runs next, and Run now for the ones I can start. When the three on a
 * clock run is changed in place: how often the sync reads what changed, and the times of the
 * nightly full sync and the daily check, in the time zone the worker uses. Each of those is a
 * setting (jobs.syncChanges.*, jobs.fullSync.*, jobs.dailyCheck.*), saved by itself as it's changed, and
 * each of the three is a part of the section, as its settings' ids name it (M36): the page's menu
 * and the command bar bring its row into view. The scan
 * of every open item says how far it got while it runs, and has Stop. Every job only reads from
 * the tools. The embeddings job is a model's, so it isn't there while AI is off (CLAUDE.md, hard
 * rule 10); the scans compare words then.
 */
import { SYNC_EVERY_MINUTES, isRunnableJob, isStoppableJob, type JobKey, type JobStatus, type JobsOverview, type ScheduledJob, type SettingId, type SettingPart, type StoppableJob } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Square } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { JobIcon } from "@/components/job-icon";
import { Problem } from "@/components/item-actions";
import { draftKeys, useDraftText, useSettingMark } from "@/components/setting-row";
import { ANCHOR, partAnchor } from "@/lib/settings-sections";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { dateTime, dayKey, errorMessage, timeAgo, timeOfDay } from "@/lib/format";
import { JOB_TRIGGERS, JOB_WORDS } from "@/lib/jobs";
import { queryKeys, useAiOn, useChangeSettings, useJobs, useSetting } from "@/lib/queries";
import { CHOICE_LABELS } from "@/lib/setting-rows";

const AFTER_A_SYNC: JobKey[] = ["placements", "reconcile", "embeddings"];
const WHEN_ASKED: JobKey[] = ["scanItem", "scanAll", "notify"];
/** The jobs that are a model's: not there while AI is off. */
const AI_JOBS: readonly JobKey[] = ["embeddings"];
/** The jobs that have nothing to do while duplicate detection is off. */
const DUPLICATE_JOBS: readonly JobKey[] = ["embeddings", "scanItem", "scanAll"];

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
  const { running, queued, retryAt, last, next } = status;
  const lines: ReactNode[] = [];
  if (running) {
    lines.push(
      <span key="running" className="flex items-center gap-1.5 text-foreground">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Running since {timeOfDay(running.since)}, for {durationWords(now - Date.parse(running.since))}
        {running.progress ? `: ${running.progress}` : ""}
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
  // Once a run I started went well, the next try is only a sync more.
  if (retryAt && !running && queued === 0 && last?.outcome !== "succeeded") lines.push(<span key="retry">Tries again by itself {nextWords(retryAt, now)}.</span>);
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

/** Stop, while a job that can be stopped runs or waits: it ends after the item it's on. */
function StopNow({ job }: { job: StoppableJob }) {
  const client = useQueryClient();
  const stop = useMutation({
    mutationFn: () => api.stopJob(job),
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }),
  });
  const stopping = stop.isPending || stop.data?.status === "stopping";
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="outline" disabled={stopping} title="It stops after the item it's on. Items scanned keep what the scan found." onClick={() => stop.mutate()} aria-label={`Stop ${JOB_WORDS[job].name}`}>
        {stopping ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Square />}
        {stopping ? "Stopping" : "Stop"}
      </Button>
      {stop.isError && <Problem text={errorMessage(stop.error)} />}
    </div>
  );
}

/** One job. `blocked` says why Run now can't be used here, such as no connection to the job queue. */
function JobRow({
  job,
  status,
  now,
  schedule,
  runnable,
  blocked,
  part,
}: {
  job: JobKey;
  status: JobStatus | undefined;
  now: number;
  schedule: ReactNode;
  runnable: boolean;
  blocked?: string | undefined;
  /** The part of the section it is, for a job on a clock: where the menu finds it. */
  part?: string;
}) {
  const words = JOB_WORDS[job];
  // A run that failed and waits for its next try doesn't keep me from starting one now. The scan of every
  // open item is one run over many steps, so a step's next try is the run still going, and can be stopped.
  const busy = Boolean(status?.running) || (status?.queued ?? 0) > 0 || (isStoppableJob(job) && status?.retryAt !== undefined);
  return (
    <Item role="listitem" variant="outline" size="sm" className="items-start" data-job={job} {...(part ? { id: partAnchor("jobs", part), [ANCHOR]: "" } : {})}>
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
          {busy && isStoppableJob(job) && blocked === undefined ? <StopNow job={job} /> : <RunNow job={job} disabled={busy || blocked !== undefined} note={blocked} />}
        </ItemActions>
      )}
    </Item>
  );
}

/** The settings that say when each job on a clock runs: whether it does at all, and how often or at what time. */
const SCHEDULE_SETTINGS = {
  poll: { part: "syncChanges", on: "jobs.syncChanges.enabled", when: "jobs.syncChanges.everyMinutes" },
  full: { part: "fullSync", on: "jobs.fullSync.enabled", when: "jobs.fullSync.at" },
  notifyDaily: { part: "dailyCheck", on: "jobs.dailyCheck.enabled", when: "jobs.dailyCheck.at" },
} as const satisfies Record<ScheduledJob, { part: SettingPart<"jobs">; on: SettingId; when: SettingId }>;

const EVERY_MINUTES = CHOICE_LABELS["jobs.syncChanges.everyMinutes"];

/**
 * A switch and what goes with it: how often, or at what time. Each is a setting, changed in
 * place and saved by itself: the switch and the choice at once, the time when I leave its field
 * or press Enter. The job queue gets the new times as what follows the change.
 */
function ScheduleControls({ job, timeZone }: { job: ScheduledJob; timeZone: string }) {
  const id = useId();
  const ids = SCHEDULE_SETTINGS[job];
  const on = useSetting(ids.on);
  const when = useSetting(ids.when);
  const change = useChangeSettings();
  const onMark = useSettingMark<HTMLSpanElement>(ids.on);
  const whenMark = useSettingMark<HTMLSpanElement>(ids.when);
  const label = JOB_WORDS[job].name;
  // What's being saved shows at once; a change that's refused goes back to what's saved, and says why.
  const sending = change.isPending ? change.variables.set : undefined;
  const sent = <T,>(setting: SettingId, saved: T): T => (sending && Object.hasOwn(sending, setting) ? (sending[setting] as T) : saved);
  const isOn = sent(ids.on, on.value);
  const at = useDraftText(typeof when.value === "string" ? when.value : "");
  const saveTime = () => {
    if (!at.dirty) return;
    if (!/^\d\d:\d\d$/.test(at.text) || at.text === when.value) at.settle(typeof when.value === "string" ? when.value : "");
    else change.mutate({ set: { [ids.when]: at.text } }, { onSuccess: (view) => at.settle(String(view.values[ids.when])) });
  };
  const mark = "rounded-md outline-offset-4 data-[marked=true]:outline-2 data-[marked=true]:outline-ring";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span ref={onMark.ref} data-setting={ids.on} data-marked={onMark.marked} className={`flex items-center gap-2 ${mark}`}>
          <Switch id={`${id}-on`} checked={isOn} onCheckedChange={(next) => change.mutate({ set: { [ids.on]: next } })} aria-label={`${label} on a schedule`} />
          <label htmlFor={`${id}-on`} className="text-xs text-muted-foreground">
            {isOn ? "On" : "Off"}
          </label>
        </span>
        <span ref={whenMark.ref} data-setting={ids.when} data-marked={whenMark.marked} className={`flex items-center gap-2 ${mark}`}>
          {job === "poll" ? (
            <Select value={String(sent(ids.when, when.value))} disabled={!isOn} onValueChange={(value) => change.mutate({ set: { [ids.when]: Number(value) } })}>
              <SelectTrigger size="sm" className="w-44" aria-label="How often the sync reads what changed">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SYNC_EVERY_MINUTES.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {EVERY_MINUTES[String(minutes)]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <>
              <label htmlFor={`${id}-at`} className="text-xs text-muted-foreground">
                {job === "full" ? "Every night at" : "Every day at"}
              </label>
              <Input
                id={`${id}-at`}
                type="time"
                required
                className="h-8 w-32"
                disabled={!isOn}
                value={at.text}
                onChange={(event) => {
                  if (!at.dirty) change.reset();
                  at.type(event.target.value);
                }}
                onBlur={saveTime}
                onKeyDown={draftKeys(saveTime, () => at.settle(typeof when.value === "string" ? when.value : ""))}
              />
              <span className="text-xs text-muted-foreground">{timeZone}</span>
            </>
          )}
        </span>
        {change.isSuccess && (
          <span role="status" className="text-xs text-muted-foreground">
            Saved.
          </span>
        )}
      </div>
      {change.isError && <Problem text={errorMessage(change.error)} />}
    </div>
  );
}

function Scheduled({ overview, now }: { overview: JobsOverview; now: number }) {
  const status = (job: JobKey) => overview.jobs.find((entry) => entry.key === job);
  return (
    <section aria-label="On a schedule" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">On a schedule</h3>
      <ItemGroup role="list" className="gap-2">
        {(["poll", "full", "notifyDaily"] as const).map((job) => (
          <JobRow
            key={job}
            job={job}
            part={SCHEDULE_SETTINGS[job].part}
            status={status(job)}
            now={now}
            runnable
            blocked={overview.connected ? undefined : NOT_CONNECTED}
            schedule={<ScheduleControls job={job} timeZone={overview.timeZone} />}
          />
        ))}
      </ItemGroup>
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
          const off = DUPLICATE_JOBS.includes(job) && !overview.duplicates ? "Duplicate detection is off. It's turned on under AI." : undefined;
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
  const ai = useAiOn();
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
      <Group title="After a sync" jobs={AFTER_A_SYNC.filter((job) => ai || !AI_JOBS.includes(job))} overview={overview} now={now} />
      <Group title="When asked" jobs={WHEN_ASKED} overview={overview} now={now} />
    </div>
  );
}
