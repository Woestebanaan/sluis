/**
 * `pnpm --filter @planner/desktop measure:looks [url] [runs] [out.json]`: times each view's first
 * look in a real browser against a running sluis (PLAN.md milestone 25, docs/notes/desktop.md).
 *
 * For every view: a new browser profile with nothing cached, the page
 * opened, and every /api request it makes until the page has asked nothing for half a second.
 * The first look is when the last of those answers arrived, counted from opening the page: the
 * median of the runs after one warm-up. With a file to write, it also keeps what each view asked
 * for, which `measure:waits` asks again.
 *
 * It needs Playwright's Chromium: `pnpm --filter @planner/web exec playwright install chromium`,
 * and SLUIS_KEY: the key sluis was started with (run-key.ts).
 */
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { KEY_NAME } from "../key";
import { runKey } from "./run-key";

const [base = "http://127.0.0.1:8780", runsText = "3", out] = process.argv.slice(2);
const runs = Number(runsText);
const key = runKey();
const VIEWS = [
  ["graph", "/views/graph"],
  ["board", "/views/board"],
  ["list", "/views/list"],
  ["plan", "/views/plan"],
  ["activity", "/activity"],
] as const;
const QUIET_MS = 500;
const GIVE_UP_MS = 60_000;

export interface AskedRequest {
  method: string;
  path: string;
  body?: string;
  /** When it was sent, in ms since the page was opened. */
  at: number;
  ms?: number;
  status?: number;
}
export interface FirstLooks {
  [view: string]: { firstLookMs: number; looks: number[]; requests: AskedRequest[] };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const browser = await chromium.launch();
const results: FirstLooks = {};
for (const [name, path] of VIEWS) {
  const looks: number[] = [];
  let requests: AskedRequest[] = [];
  for (let run = 0; run <= runs; run += 1) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    // As the app's own window has it after opening the address with the key.
    await context.addCookies([{ name: KEY_NAME, value: key, url: base, httpOnly: true, sameSite: "Strict" }]);
    const page = await context.newPage();
    const asked: AskedRequest[] = [];
    let open = 0;
    let lastAnswer = 0;
    const started = performance.now();
    page.on("request", (request) => {
      const url = new URL(request.url());
      // The event stream never ends, so it isn't part of a first look.
      if (!url.pathname.startsWith("/api/") || url.pathname === "/api/events") return;
      open += 1;
      const body = request.postData();
      const entry: AskedRequest = { method: request.method(), path: url.pathname + url.search, ...(body ? { body } : {}), at: Math.round(performance.now() - started) };
      asked.push(entry);
      const done = (status?: number) => {
        open -= 1;
        lastAnswer = performance.now() - started;
        entry.ms = Math.round(lastAnswer - entry.at);
        if (status !== undefined) entry.status = status;
      };
      request.response().then(
        (response) => done(response?.status()),
        () => done(),
      );
    });
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    for (;;) {
      await page.waitForTimeout(100);
      const now = performance.now() - started;
      if ((open === 0 && asked.length > 0 && now - lastAnswer > QUIET_MS) || now > GIVE_UP_MS) break;
    }
    // The first run warms the browser and the database's cache.
    if (run > 0) looks.push(Math.round(lastAnswer));
    requests = asked;
    await context.close();
  }
  results[name] = { firstLookMs: median(looks), looks, requests };
  const slowest = [...requests].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0))[0];
  console.log(`${name.padEnd(9)} first look ${String(median(looks)).padStart(5)} ms (runs: ${looks.join(", ")}); ${requests.length} requests, the slowest ${slowest?.path} ${slowest?.ms} ms`);
}
await browser.close();
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
