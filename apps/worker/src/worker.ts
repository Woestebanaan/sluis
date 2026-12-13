/**
 * The worker's jobs, on pg-boss (PLAN.md section 12): sync.poll, sync.full,
 * placements.rebuild (which also counts the tags in use, milestone 17), drafts.reconcile,
 * embeddings.update, duplicates.scan-item and duplicates.scan-all (scan-all.ts, a step at a time
 * behind the scans I ask for), and notify and notify.daily (milestone 16, which find
 * notifications; the desktop app's shell shows them, PLAN.md M27 step 8). After
 * each sync it tells the api, which tells open browsers. Every job run is a span and a
 * measurement (telemetry.ts), and the log is OpenTelemetry's (docs/notes/observability.md).
 * Each run is also recorded with what it did, for the settings page (job_runs; recorded.ts,
 * which writes a failed run in the log too), and the
 * scheduled jobs run when the settings say, in this machine's time zone (packages/db/src/jobs.ts).
 *
 * Which tools it reads and which models it uses come from the settings page (live.ts, PLAN.md
 * milestone 24), asked for when a job starts: it starts and waits when nothing is connected yet.
 *
 * startWorker takes the database and the job queue from whoever runs it: the worker's own
 * process (index.ts) hands it Postgres, and the desktop spike (apps/desktop, PLAN.md milestone
 * 25) a database in a folder, with the api in the same process.
 */
import type { ToolReader } from "@planner/connectors";
import { JOB_QUEUES as QUEUES, jobSchedulesOf, myIdsOf, SETTINGS_AI, tokenDatesOf } from "@planner/core";
import {
  countIndexedOpenItems,
  countOpenItems,
  dropFinishedCandidates,
  interruptJobRuns,
  notifyEvent,
  listSecrets,
  readSyncState,
  rebuildTags,
  safeErrorText,
  scheduleJobs,
  type Db,
  type SettingsKeys,
} from "@planner/db";
import { exceptionAttributes, log, type Meter, type Tracer } from "@planner/telemetry";
import { setTimeout as sleep } from "node:timers/promises";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { scanItem, ScanItemError, ScanJudgeError } from "./duplicates";
import { updateEmbeddings } from "./embeddings";
import { liveModels, liveReaders, lookForMapping, type WorkerSettings } from "./live";
import { embeddingsCall } from "./models";
import { recordedRun, type RunNote } from "./recorded";
import { runScanAllStep, SCAN_ALL, SCAN_ALL_RETRIES } from "./scan-all";
import { detectMe, failureMessage, rebuildPlacements, reconcileDrafts, syncFull, syncLine, syncPoll, type JobDeps, type SyncSummary } from "./jobs";
import { chatJudge } from "./judge";
import { dailyCheck, notifyRunSchema, ONCE_A_DAY, showNotification, SyncTrouble, type NotificationShower } from "./notify";
import type { NotifyJob } from "@planner/core";
import { workerTelemetry } from "./telemetry";

/** Queues of jobs that no longer exist, whose schedules an older release may have left behind. */
const RETIRED_SCHEDULES = ["duplicates.judge"];
/** A scan I'm waiting for: picked up within half a second (pg-boss's least) rather than its default two. */
const SCAN_POLLING_SECONDS = 0.5;
const FULL_SYNC_LIMIT_SECONDS = 4 * 60 * 60;

const itemJobSchema = z.object({ itemId: z.string().min(1) });


function logSummary(job: string, summary: SyncSummary): void {
  for (const project of summary.projects) {
    if (project.busy) continue;
    const attributes = { "messaging.destination.name": job, "sluis.tool": project.source, "sluis.project": project.project, read: project.read, changed: project.changed, removed: project.removed, forgotten: project.forgotten };
    const counts = `read ${project.read}, changed ${project.changed}, removed ${project.removed}${project.forgotten ? `, forgot ${project.forgotten} finished long ago` : ""}`;
    if (project.error) log.error(`${job} ${project.source}/${project.project}: ${counts}. Failed: ${project.error}`, attributes);
    else log.info(`${job} ${project.source}/${project.project}: ${counts}`, attributes);
    for (const skipped of project.skipped) log.warn(`${job} skipped ${skipped.itemId}: ${skipped.reason}`, { "messaging.destination.name": job, "sluis.item": skipped.itemId });
  }
  for (const error of summary.catalogErrors) log.warn(`${job}: ${error}`, { "messaging.destination.name": job });
}

const warnFailed = (what: string) => (error: unknown) => {
  const message = safeErrorText(error);
  log.warn(`${what}: ${message}`, exceptionAttributes(error, message));
};

export interface WorkerDeps {
  db: Db;
  /** The job queue, not started yet. startWorker starts it, and the worker's stop() stops it. */
  boss: PgBoss;
  /** The key that opens the read tokens and the chat model's key. Never the write tokens' key. */
  keys: SettingsKeys;
  /** The settings in use, to read: settings.jsonc's, as its store has them. The jobs change none. */
  settings: WorkerSettings;
  /** How the process runs: CONNECTORS_MODE, SYNC_DONE_DAYS. */
  env: Record<string, string | undefined>;
  /** The time zone the schedules' times are in: this machine's (apps/desktop/src/env.ts). */
  timeZone: string;
  telemetry: { tracer: Tracer; meter: Meter };
  /** Where the notify job hands a notification to be shown: the desktop app's shell (PLAN.md M27, step 8). Without it, none shows. */
  notifications?: NotificationShower;
}

export interface RunningWorker {
  /** Lets running jobs finish, then stops the queue. The database is the caller's to close. */
  stop(): Promise<void>;
}

/** Registers every job on the queue, puts the schedules in place and starts what a fresh start needs. */
export async function startWorker({ db, boss, keys, settings, env, timeZone, telemetry, notifications }: WorkerDeps): Promise<RunningWorker> {
  const observe = workerTelemetry(telemetry.tracer, telemetry.meter);
  // What's connected, and the models, as Settings has them when a job starts.
  const currentReaders = liveReaders(db, keys, settings, env);
  const currentModels = liveModels(db, keys, settings, (models) => ({
    embed: models.embeddings ? observe.embed(models.embeddings, embeddingsCall(models.embeddings)) : undefined,
    judge: models.chat ? chatJudge(models.chat, telemetry) : undefined,
  }));
  // Who I am in the tools is the settings page's too: whom each read token belongs to, unless I chose someone.
  const jobDeps = async (): Promise<JobDeps> => ({ db, readers: (await currentReaders()).readers, me: myIdsOf(settings.values()) });
  /** Asks the tools whose tokens these are. A change shows on the settings page and in Mine at once. */
  const findMe = async (readers: readonly ToolReader[], onlyNeverAsked: boolean) => {
    const changed = await detectMe({ db, readers }, { onlyNeverAsked }).catch((error: unknown) => {
      warnFailed("Couldn't find out whose tokens these are")(error);
      return false;
    });
    // Whose a read token is counts as me until I choose someone: the layer under the file, which tells the page too.
    if (changed) await settings.refound().catch(warnFailed("Couldn't hand on who the tokens belong to"));
  };
  /** Whether a connected project was never read in full: boards, types and all are still to come. */
  const neverSynced = async (readers: readonly ToolReader[]) => {
    for (const reader of readers) {
      for (const project of reader.projects) {
        const state = await readSyncState(db, reader.system, project);
        if (!state?.lastFullAt) return true;
      }
    }
    return false;
  };

  // Runs left unfinished went with the worker that ran them. Before this one starts any.
  const interrupted = await interruptJobRuns(db, new Date()).catch((error: unknown) => {
    warnFailed("Couldn't close the runs an earlier worker left")(error);
    return 0;
  });
  if (interrupted > 0) log.info(`${interrupted} job runs ended with the worker before this one.`);

  // Every job run in a span of its own, measured and recorded, named by its queue.
  const work = <T, R = void>(queue: string, handler: (jobs: { data?: T }[], note: RunNote) => Promise<R>, options: { pollingIntervalSeconds?: number } = {}) =>
    boss.work<T>(queue, options, (jobs) => observe.job(queue, () => recordedRun(db, queue, (note) => handler(jobs, note))));
  boss.on("error", warnFailed("Job queue error"));
  await boss.start();

  // stately: at most one waiting and one running. These jobs cover everything, so more would be the same work.
  await boss.createQueue(QUEUES.poll, { policy: "stately", retryLimit: 0 });
  await boss.createQueue(QUEUES.full, { policy: "stately", retryLimit: 2, retryBackoff: true, retryDelay: 300, expireInSeconds: FULL_SYNC_LIMIT_SECONDS });
  await boss.createQueue(QUEUES.placements, { policy: "stately", retryLimit: 2, retryDelay: 30 });
  await boss.createQueue(QUEUES.reconcile, { policy: "stately", retryLimit: 2, retryDelay: 30 });
  // The first fill of a big project takes a while on CPU (about 12 texts a second).
  await boss.createQueue(QUEUES.embeddings, { policy: "stately", retryLimit: 3, retryBackoff: true, retryDelay: 60, expireInSeconds: 4 * 60 * 60 });
  // stately per item (the api sends the item's id as the singleton key): clicking twice queues one scan.
  // No retry: I'm waiting for it, and a retry minutes later would look like nothing happened.
  await boss.createQueue(QUEUES.scanItem, { policy: "stately", retryLimit: 0, expireInSeconds: 10 * 60 });
  // The scan of every open item, a step at a time: stately, so a step runs while it sends the next one to wait.
  // The heartbeat lets Stop reach the step that runs, and tells pg-boss a step ended with the worker, which then
  // runs it again from where it started. Steps done are kept an hour, not a week: a run makes hundreds.
  await boss.createQueue(QUEUES.scanAll, {
    policy: "stately",
    retryLimit: SCAN_ALL_RETRIES,
    retryDelay: 10,
    expireInSeconds: 30 * 60,
    heartbeatSeconds: 10,
    deleteAfterSeconds: 60 * 60,
  });
  // standard: each job is for a different item, and a duplicate only costs one extra read.

  // A browser missing an update is no reason to fail a sync that worked.
  const announce = async (changed: boolean) => {
    await notifyEvent(db, { type: "sync.finished", changed }).catch(warnFailed("Couldn't announce the sync"));
  };

  // Notifications (milestone 16). Standard: each job is its own notification.
  await boss.createQueue(QUEUES.notify, { policy: "standard", retryLimit: 0, expireInSeconds: 5 * 60 });
  await boss.createQueue(QUEUES.notifyDaily, { policy: "stately", retryLimit: 1, retryDelay: 600 });
  const trouble = new SyncTrouble();
  /** Queues notifications; one a day per key when given. Nothing waits on a notification, so a failure here only warns. */
  const queueNotifications = async (jobs: readonly { job: NotifyJob; key?: string }[]) => {
    for (const { job, key } of jobs) {
      await boss.send(QUEUES.notify, { job }, key ? { singletonKey: key, ...ONCE_A_DAY } : {}).catch(warnFailed("Couldn't queue a notification"));
    }
  };

  const afterSync = async (summary: SyncSummary) => {
    // A sync that changed something is announced once, by the placements job, when the cards sit
    // where they should: browsers read every view again on each announcement.
    if (summary.changed) await boss.send(QUEUES.placements);
    else await announce(false);
    await queueNotifications([...summary.projects.flatMap((project) => project.notifications.map((job) => ({ job }))), ...trouble.after(summary)]);
  };

  /** What a sync did, followed by why a connected tool wasn't read. */
  const withProblems = (line: string, problems: readonly string[]) => [line, ...problems].join(" ");

  await work(QUEUES.poll, async (_jobs, note) => {
    const { readers, problems } = await currentReaders();
    if (readers.length === 0) {
      note.summary = problems.join(" ");
      return;
    }
    // A project connected a moment ago has everything still to read, boards and types too:
    // that's the full sync's work, and it shouldn't have to wait for the night.
    if (await neverSynced(readers)) {
      await boss.send(QUEUES.full);
      note.summary = "A connected project was never read in full, so the full sync was started instead.";
      return;
    }
    // The first read with a connection also asks whose token it is; after that the full sync asks.
    await findMe(readers, true);
    const summary = await syncPoll(await jobDeps());
    note.summary = withProblems(syncLine(summary), problems);
    for (const problem of problems) log.warn(`${QUEUES.poll}: ${problem}`, { "messaging.destination.name": QUEUES.poll });
    logSummary(QUEUES.poll, summary);
    observe.sync("poll", summary);
    await afterSync(summary);
    // Failed projects are recorded in sync_state, and the next tick retries them anyway.
  });

  await work(QUEUES.full, async (_jobs, note) => {
    // The night's look at what the tools offer, so a board made yesterday is on the settings page to pick.
    await lookForMapping(db, keys, settings, env).catch(warnFailed("Couldn't look in the tools for the mapping's fields and boards"));
    const { readers, problems } = await currentReaders();
    if (readers.length === 0) {
      note.summary = problems.join(" ");
      return;
    }
    await findMe(readers, false);
    const summary = await syncFull(await jobDeps());
    note.summary = withProblems(syncLine(summary), problems);
    for (const problem of problems) log.warn(`${QUEUES.full}: ${problem}`, { "messaging.destination.name": QUEUES.full });
    logSummary(QUEUES.full, summary);
    observe.sync("full", summary);
    await afterSync(summary);
    const failed = failureMessage(summary);
    if (failed) throw new Error(failed);
  });

  // One notification, to the desktop app's shell if Settings wants its kind (PLAN.md M27, step 8).
  // The run says its kind, never what it says.
  await work<unknown>(QUEUES.notify, async ([job], note) => {
    const run = notifyRunSchema.parse(job?.data);
    note.summary = showNotification({ settings: settings.values(), shower: notifications }, run.job);
  });

  await work(QUEUES.notifyDaily, async (_jobs, note) => {
    const { readers } = await currentReaders();
    const jobs = dailyCheck({ tokens: tokenDatesOf(settings.values(), await listSecrets(db)), tools: readers.map((reader) => reader.system) });
    await queueNotifications(jobs);
    note.summary = `${jobs.length === 0 ? "No token runs out within a week" : `${jobs.length} ${jobs.length === 1 ? "warning" : "warnings"} about tokens`}.`;
  });

  /** The tags in use (PLAN.md M17). A failure only leaves the list as it was. */
  const countTags = async () => {
    const { tags } = await rebuildTags(db).catch((error: unknown) => {
      log.warn(`Couldn't count the tags in use: ${safeErrorText(error)}`);
      return { tags: -1 };
    });
    if (tags >= 0) log.info(`tags: ${tags} tags in use`, { tags });
  };

  await work(QUEUES.placements, async (_jobs, note) => {
    try {
      const { boards, placements } = await rebuildPlacements(await jobDeps());
      note.summary = `${placements} cards on ${boards} boards.`;
      log.info(`${QUEUES.placements}: ${placements} placements on ${boards} boards`, { boards, placements });
      // The tags in use follow the items, and their colors the boards a full sync refreshed.
      await countTags();
    } finally {
      // Also when it failed: the sync's items changed, and this is its only announcement.
      await announce(true);
    }
    // Moves are judged by where cards sit, so drafts are reconciled after placements.
    await boss.send(QUEUES.reconcile);
    if ((await currentModels()).settings.enabled) await boss.send(QUEUES.embeddings);
  });

  const announceDuplicates = async () => {
    await notifyEvent(db, { type: "duplicates.changed" }).catch(warnFailed("Couldn't announce new duplicate suggestions"));
  };

  // Jobs queued before duplicate detection was turned off find nothing to do. Without an
  // embeddings model, scans compare words only, and only finished items' pairs are cleared here.
  await work(QUEUES.embeddings, async (_jobs, note) => {
    const { settings: models, embed } = await currentModels();
    if (!models.enabled) {
      note.summary = "Duplicate detection is off, so there was nothing to do.";
      return;
    }
    const dropped = await dropFinishedCandidates(db);
    note.summary = `${dropped} pairs of finished items dropped. No embeddings model, so scans compare words.`;
    if (models.embeddings && embed) {
      const result = await updateEmbeddings({ db, embed, model: models.embeddings.model });
      // How many are in the index too: "0 embedded" alone reads like an empty one, when everything is up to date.
      const [indexed, open] = await Promise.all([countIndexedOpenItems(db, models.embeddings.model), countOpenItems(db)]);
      note.summary = `${result.embedded} embedded, ${result.dropped} dropped as done or removed. ${indexed} of ${open} open items are in the index.`;
      log.info(`${QUEUES.embeddings}: ${result.embedded} embedded, ${result.unchanged} changed without a new text, ${result.dropped} dropped as done or removed`, result);
      observe.embeddings(result);
    }
    if (dropped > 0) await announceDuplicates();
  });

  /**
   * One item's scan, measured and logged: what's most alike shows as soon as it's found
   * (duplicates.changed), and again with the judge's verdicts. `warn`: say what's wrong with the
   * models, once a scan; the scan of every open item would say it for each item.
   */
  const scanOne = async (itemId: string, queue: string, warn: boolean) => {
    try {
      const { settings: models, embed, judge, problems } = await currentModels();
      if (!models.enabled) throw new ScanItemError(`Duplicate detection is turned off. Turn it on in ${SETTINGS_AI}.`);
      if (warn) for (const problem of problems) log.warn(`${queue}: ${problem}`, { "messaging.destination.name": queue });
      const scan = await scanItem({
        db,
        itemId,
        embed,
        embeddingModel: models.embeddings?.model,
        judge,
        judgeModel: models.chat?.model,
        onFound: announceDuplicates,
      });
      await announceDuplicates();
      observe.scanned("succeeded", scan);
      const verdicts = scan.unchanged ? "the judge's verdicts unchanged" : `${scan.judged} judged in ${(scan.judgeMs / 1000).toFixed(1)} s`;
      log.info(`${queue} ${itemId}: ${scan.found} pairs in ${scan.searchMs} ms${scan.embedded ? " after embedding it again" : ""}, ${verdicts}`, {
        "sluis.item": itemId,
        found: scan.found,
        judged: scan.judged,
        "search.ms": scan.searchMs,
        "judge.ms": scan.judgeMs,
      });
      return { ...scan, verdicts };
    } catch (error) {
      observe.scanned(error instanceof ScanItemError ? "refused" : error instanceof ScanJudgeError ? "unjudged" : "failed");
      // The pairs it found are stored even when the judge didn't answer: show them.
      if (error instanceof ScanJudgeError) await announceDuplicates();
      throw error;
    }
  };

  /** Scans I asked for, or the agent did, running now: the scan of every open item waits while there are any. */
  let asked = 0;

  // One item's duplicates, because I asked or the agent did.
  await work<unknown, { found: number; judged: number }>(
    QUEUES.scanItem,
    async ([job], note) => {
      const { itemId } = itemJobSchema.parse(job?.data);
      asked += 1;
      try {
        const scan = await scanOne(itemId, QUEUES.scanItem, true);
        note.summary = `${itemId}: ${scan.found} pairs, ${scan.verdicts}.`;
        return { found: scan.found, judged: scan.judged };
      } finally {
        asked -= 1;
      }
    },
    { pollingIntervalSeconds: SCAN_POLLING_SECONDS },
  );

  // Every open item's duplicates, a step at a time (scan-all.ts), when I clicked Run now: it records its own run,
  // which spans the steps.
  const ahead = async () => {
    while (asked > 0) await sleep(SCAN_ALL.waitMs);
  };
  await boss.work<unknown>(QUEUES.scanAll, { pollingIntervalSeconds: SCAN_POLLING_SECONDS }, ([job]) =>
    observe.job(QUEUES.scanAll, async () => {
      if (!job) return;
      const end = await runScanAllStep({
        db,
        queue: QUEUES.scanAll,
        job,
        enabled: (await currentModels()).settings.enabled,
        jobs: {
          cancelled: async (id) => (await boss.getJobById(QUEUES.scanAll, id))?.state === "cancelled",
          send: async (state) => {
            const sent = (await boss.send(QUEUES.scanAll, state)) !== null;
            if (!sent) log.warn(`${QUEUES.scanAll}: another scan of every open item waits already, so this one ends here.`);
            return sent;
          },
        },
        scan: (itemId) => scanOne(itemId, QUEUES.scanAll, false),
        ahead,
      });
      if (end !== "next") log.info(`${QUEUES.scanAll}: the run ended (${end}).`, { "messaging.destination.name": QUEUES.scanAll });
    }),
  );

  await work(QUEUES.reconcile, async (_jobs, note) => {
    const { applied, outOfDate } = await reconcileDrafts(await jobDeps());
    note.summary = applied + outOfDate === 0 ? "Every open draft still fits." : `${applied} drafts already done in the tools, ${outOfDate} out of date.`;
    if (applied + outOfDate === 0) return;
    log.info(`${QUEUES.reconcile}: ${applied} drafts already done in the tools, ${outOfDate} out of date`, { applied, outOfDate });
    await notifyEvent(db, { type: "drafts.changed" }).catch(warnFailed("Couldn't announce the reconciled drafts"));
  });

  // When the settings say, in this machine's time zone. A change of them while sluis runs is put in place by whoever follows the settings (apps/api's settings-follow.ts).
  await scheduleJobs(boss, jobSchedulesOf(settings.values()), timeZone);
  for (const retired of RETIRED_SCHEDULES) await boss.unschedule(retired).catch(() => {});

  // A database from before the tags table, or after a deploy, has the tags in use at once.
  await countTags();

  // What Settings has when the worker starts. Nothing connected, or a mapping that isn't
  // filled in, is no reason to stop: the jobs say so on the settings page, and it's fixed there.
  try {
    const { readers, mode, problems } = await currentReaders();
    // A fresh database shouldn't have to wait for the night.
    if (await neverSynced(readers)) await boss.send(QUEUES.full);
    for (const problem of problems) log.info(problem);
    log.info(`Worker started (${mode} connectors): ${readers.length > 0 ? readers.map((reader) => `${reader.system} [${reader.projects.join(", ")}]`).join(", ") : "nothing to read yet"}.`);
  } catch (error) {
    log.warn(`Worker started, but the connections can't be used yet: ${safeErrorText(error)}`);
  }
  // Otherwise embeddings only follow a sync that changed something, so a deploy, a new
  // embedding model or a database from before them would wait for an edit. It skips what's
  // unchanged, so catching up on every start is cheap.
  const startModels = await currentModels();
  if (startModels.settings.enabled) await boss.send(QUEUES.embeddings);
  else log.info(`Duplicate detection is off: no embeddings, and scans are refused. It's turned on in ${SETTINGS_AI}.`);

  return {
    stop: async () => {
      await boss.stop({ graceful: true, timeout: 30_000 });
    },
  };
}
