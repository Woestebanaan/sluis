/**
 * `pnpm --filter @planner/desktop measure:waits <url> <looks.json> [job]`: what a page waits for
 * while the app works (PLAN.md milestone 25, docs/notes/desktop.md, "One connection").
 *
 * Times a search three ways. Then keeps asking for each view's main read, one request at a time,
 * as an open page does on every update; starts a job from the settings page's list (the cards'
 * rebuild unless another is named; "poll" is a sync of changes); and reports each read's median
 * and longest wait before, while and after the job and what it starts (drafts checked again, the
 * tidy a few seconds later). `looks.json` is what `measure:looks` wrote: the requests to repeat.
 * SLUIS_KEY is the key sluis was started with (run-key.ts).
 */
import { readFileSync } from "node:fs";
import { keyCookie } from "../key";
import type { AskedRequest, FirstLooks } from "./first-looks";
import { runKey } from "./run-key";

const [base, looksFile, job = "placements"] = process.argv.slice(2);
if (!base || !looksFile) {
  console.error("Usage: measure:waits <url> <looks.json> [job]. Run measure:looks first, with a file to write.");
  process.exit(1);
}
const looks = JSON.parse(readFileSync(looksFile, "utf8")) as FirstLooks;
// As the app's own page sends them: with this run's key, and saying where the change is from, which the api asks of a change.
const headers = { "content-type": "application/json", "sec-fetch-site": "same-origin", cookie: keyCookie(runKey()) };
const call = async (method: string, path: string, body?: string) => {
  const started = performance.now();
  const response = await fetch(base + path, { method, headers, ...(body ? { body } : {}) });
  const text = await response.text();
  return { ms: performance.now() - started, status: response.status, text };
};
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A search as the list runs it. The words are the generated data's: a common one, a rarer one, an item's key.
for (const text of process.env.SEARCHES?.split(",") ?? ["checkout", "webhook", "K1-12"]) {
  const times: number[] = [];
  let total = 0;
  for (let i = 0; i < 4; i += 1) {
    const answer = await call("POST", "/api/list", JSON.stringify({ query: { includeDrafts: true, text } }));
    if (i > 0) times.push(answer.ms);
    total = (JSON.parse(answer.text) as { total: number }).total;
  }
  console.log(`search "${text}": ${Math.round(median(times))} ms, ${total} matches`);
}

/** The read that carries each view's items. */
const MAIN_READ = { graph: "/api/tree/levels", board: "/api/board", list: "/api/list", plan: "/api/tree/levels", activity: "/api/activity" };
const reads = Object.entries(MAIN_READ).flatMap(([view, path]) => {
  const request: AskedRequest | undefined = looks[view]?.requests.find((asked) => asked.path.startsWith(path));
  return request ? [{ view, request }] : [];
});

type Phase = "before" | "during" | "after";
const samples: { view: string; ms: number; phase: Phase }[] = [];
let phase: Phase = "before";
let stop = false;
const asking = (async () => {
  while (!stop) {
    for (const { view, request } of reads) samples.push({ view, ms: (await call(request.method, request.path, request.body)).ms, phase });
  }
})();

interface JobState {
  key: string;
  queued: number;
  running?: unknown;
  last?: { startedAt: string; finishedAt: string; outcome: string; summary?: string; problem?: string };
}
await wait(3_000);
phase = "during";
const asked = new Date();
const run = await call("POST", `/api/jobs/${job}/run`, "{}");
if (run.status >= 400) console.error(`Couldn't start ${job}: ${run.text}`);
for (let waited = 0; waited < 600_000 && run.status < 400; waited += 250) {
  await wait(250);
  const state = (JSON.parse((await call("GET", "/api/jobs")).text) as { jobs: JobState[] }).jobs.find((entry) => entry.key === job);
  // A run that failed may wait to be tried again (the full sync is, minutes later): that run is over all the same.
  if (state?.last && !state.running && new Date(state.last.startedAt) >= new Date(asked.getTime() - 1_000)) {
    const seconds = (Date.parse(state.last.finishedAt) - Date.parse(state.last.startedAt)) / 1000;
    console.log(`${job}: ${state.last.outcome} after ${seconds.toFixed(1)} s. ${state.last.summary ?? state.last.problem ?? ""}`);
    break;
  }
}
// What the job starts goes on a little longer: the drafts' check, and the tidy five seconds after a sync.
await wait(9_000);
phase = "after";
await wait(3_000);
stop = true;
await asking;

for (const part of ["before", "during", "after"] as const) {
  const line = reads.map(({ view }) => {
    const times = samples.filter((sample) => sample.phase === part && sample.view === view).map((sample) => sample.ms);
    return times.length > 0 ? `${view} ${Math.round(median(times))}/${Math.round(Math.max(...times))}` : `${view} -`;
  });
  console.log(`${part.padEnd(7)} median/longest ms: ${line.join("  ")}`);
}
