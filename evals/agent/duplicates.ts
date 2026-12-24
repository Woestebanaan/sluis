/**
 * `pnpm eval:duplicates`: scans items for duplicates as "Scan for duplicates" does (words,
 * embeddings when EMBED_BASE_URL is set, and the AI judge at LLM_BASE_URL) on an in-memory
 * database, prints what each scan found with its verdicts and how long it took, then checks it
 * against the expectations in docs/notes/duplicate-test-data.md. With the sample data it also
 * has a GitHub Project (setup.ts; PLAN.md M34), one of whose issues is the same work as an Azure
 * DevOps story: the pair between GitHub and another tool.
 *
 *   pnpm eval:duplicates -- --data sample
 *   pnpm eval:duplicates -- --data live        # syncs the tools connected on the settings page first
 *
 * The eval names its own models, in the shell or in .env (EMBED_BASE_URL, EMBED_MODEL, EMBED_API_KEY,
 * LLM_BASE_URL, LLM_MODEL, LLM_API_KEY, JUDGE_REASONING_EFFORT): it runs beside the app, on a
 * database of its own, and has no settings page. For --data live it reads the connections and
 * their read tokens from the data folder `pnpm dev` uses (scripts/dev.mjs; stop it first), as
 * `pnpm sync:verify` does.
 *
 * Options: --data sample|live, --no-judge, --out results.json.
 * It only reads from the tools. Nothing it does reaches Jira, Azure DevOps or GitHub: the verdicts stay
 * in the in-memory database.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createReaders } from "@planner/connectors";
import { displayId, effortSchema, pairKey, SUGGESTED_VERDICTS, type WorkItem } from "@planner/core";
import { duplicateCandidates, readToolAccess, rowToItem, seedSampleData, selectItems } from "@planner/db";
import { openDataFolder } from "../../apps/desktop/src/cli/data-folder";
import { z } from "zod";
import { createTestDb } from "@planner/db/test-support";
import { scanItem } from "../../apps/worker/src/duplicates";
import { updateEmbeddings } from "../../apps/worker/src/embeddings";
import { syncFull } from "../../apps/worker/src/jobs";
import { chatJudge } from "../../apps/worker/src/judge";
import { embeddingsClient, modelSettingsOf } from "../../apps/worker/src/models";
import { githubProject } from "./setup";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    data: { type: "string", default: "sample" },
    "no-judge": { type: "boolean", default: false },
    out: { type: "string" },
  },
});

const env = z
  .object({
    EMBED_BASE_URL: z.string().optional(),
    EMBED_MODEL: z.string().optional(),
    EMBED_API_KEY: z.string().optional(),
    LLM_BASE_URL: z.string().optional(),
    LLM_MODEL: z.string().optional(),
    LLM_API_KEY: z.string().optional(),
    JUDGE_REASONING_EFFORT: z.preprocess((value) => (value === "" ? undefined : value), effortSchema.default("off")),
  })
  .parse(process.env);
const address = (value: string) => value.replace(/\/+$/, "");
const settings = modelSettingsOf({
  chat: env.LLM_BASE_URL && env.LLM_MODEL ? { baseUrl: address(env.LLM_BASE_URL), model: env.LLM_MODEL, reasoningEffort: "low", judgeEffort: env.JUDGE_REASONING_EFFORT } : null,
  embeddings: env.EMBED_BASE_URL && env.EMBED_MODEL ? { baseUrl: address(env.EMBED_BASE_URL), model: env.EMBED_MODEL } : null,
  duplicates: true,
  ...(env.LLM_API_KEY ? { chatKey: env.LLM_API_KEY } : {}),
  ...(env.EMBED_API_KEY ? { embeddingsKey: env.EMBED_API_KEY } : {}),
  problems: [],
});
const { db, close } = await createTestDb();
if (values.data === "live") {
  // The connections and their read tokens, from the app's own data folder.
  const app = await openDataFolder();
  const access = await readToolAccess(app.db, app.keys, app.values, "read").finally(() => app.close());
  const { readers, mode, problems } = createReaders(access, process.env);
  if (mode !== "live" || readers.length === 0) throw new Error(`--data live reads the tools connected on the settings page, with CONNECTORS_MODE=live. ${problems.join(" ")}`);
  const summary = await syncFull({ db, readers });
  console.log(`Synced ${summary.projects.map((p) => `${p.source}/${p.project}: ${p.read}`).join(", ")}.`);
} else {
  await seedSampleData(db);
  await githubProject(db);
}

const embed = settings.embeddings ? embeddingsClient(settings.embeddings) : undefined;
if (settings.embeddings && embed) {
  const embedded = await updateEmbeddings({ db, embed, model: settings.embeddings.model });
  console.log(`Embedded ${embedded.embedded} items with ${settings.embeddings.model}.`);
} else {
  console.log("No EMBED_BASE_URL: scans compare words only.");
}
const judge = settings.chat && !values["no-judge"] ? chatJudge(settings.chat) : undefined;
console.log(judge ? `The judge: ${settings.chat!.model}, thinking ${settings.chat!.judgeEffort}.` : "No judge: pairs show by how alike they are.");

const items = new Map((await selectItems(db, { omitDescription: true })).map(rowToItem).map((item) => [item.id, item]));
const byTitle = (title: string): WorkItem | undefined => [...items.values()].find((item) => item.title.toLowerCase() === title.toLowerCase());
const label = (id: string) => {
  const item = items.get(id);
  return item ? `${displayId(item)} ${item.title}` : id;
};

// docs/notes/duplicate-test-data.md, by title, since ids can drift.
const expectations = values.data === "live"
  ? {
      same: [
        ["Show the expected delivery date in the shopping cart", "Show expected delivery date in the cart"],
        ["Discount code gives the wrong cart total", "Cart total is wrong with a discount code"],
        ["Refund an order from the order page", "Refunds from the order page"],
        ["Let the app user know once a parcel has been sent", "Push notification when an order ships"],
        ["Download an invoice as a PDF", "Download invoices as PDF"],
        ["Password reset link expires too soon", "Password reset link expires too early"],
        ["Show the parcel location on a map", "Track a parcel on a map"],
        ["Send each support request to the right product team", "Route tickets by product"],
        ["Sign in using a passkey", "Sign in with a passkey"],
        ["Redesign the checkout", "Checkout redesign"],
        ["Blank page when the payment provider times out", "Payment provider timeout shows a blank page"],
      ],
      never: [["Show iDEAL in the method list", "Add iDEAL"], ["Add delivery date to the cart API", "Show expected delivery date in the cart"]],
      related: [["Add iDEAL", "Add Bancontact"]],
    }
  : {
      // The second pair is GitHub's issue acme/storefront#18 and Azure DevOps' #1207 (M34).
      same: [["Show the delivery date on the cart page", "Show expected delivery date in the cart"], ["Retry a failed card payment automatically", "Retry failed card payments automatically"]],
      never: [["Checkout revamp", "Guest checkout without account"]],
      related: [],
    };

/** Each item scanned once, as I would: what it found, and how long the search and the judge took. */
const timings: { item: string; ms: number; searchMs: number; judgeMs: number; judged: number }[] = [];
const scanned = new Set<string>();
const scan = async (title: string) => {
  const item = byTitle(title);
  if (!item || scanned.has(item.id) || item.status === "done" || item.status === "removed") return;
  scanned.add(item.id);
  const started = Date.now();
  const result = await scanItem({ db, itemId: item.id, embed, embeddingModel: settings.embeddings?.model, judge, judgeModel: settings.chat?.model });
  timings.push({ item: label(item.id), ms: Date.now() - started, searchMs: result.searchMs, judgeMs: result.judgeMs, judged: result.judged });
  console.log(`\nScanned ${label(item.id)} in ${((Date.now() - started) / 1000).toFixed(1)} s (search ${result.searchMs} ms, judge ${(result.judgeMs / 1000).toFixed(1)} s):`);
  for (const row of (await db.select().from(duplicateCandidates)).filter((row) => row.aId === item.id || row.bId === item.id)) {
    const other = row.aId === item.id ? row.bId : row.aId;
    const verdict = row.verdict ? `${row.verdict} ${Math.round((row.confidence ?? 0) * 100)}%` : row.status === "confirmed" ? "linked by the tool" : "not judged";
    console.log(`  ${verdict.padEnd(16)} titles ${row.score.toFixed(2)}${row.similarity !== null ? ` meaning ${row.similarity.toFixed(2)}` : ""}  ${label(other)}${row.reason ? `: ${row.reason}` : ""}`);
  }
};
for (const [a] of [...expectations.same, ...expectations.never, ...expectations.related]) await scan(a!);

const rows = await db.select().from(duplicateCandidates);
const rowFor = (a: string, b: string) => {
  const x = byTitle(a);
  const y = byTitle(b);
  return { x, y, row: x && y ? rows.find((row) => row.pairId === pairKey(x.id, y.id)) : undefined };
};
const checks: { what: string; ok: boolean }[] = [];
for (const [a, b] of expectations.same) {
  const { x, y, row } = rowFor(a!, b!);
  if (!x || !y) {
    checks.push({ what: `"${a}" and "${b}": not both found by title`, ok: false });
    continue;
  }
  const suggested = row && (row.status === "confirmed" || (row.verdict ? SUGGESTED_VERDICTS.includes(row.verdict) : row.score >= 0.6));
  checks.push({ what: `"${a}" and "${b}" ${row ? (row.verdict ? `judged ${row.verdict}` : "found, not judged") : "not a candidate"}`, ok: Boolean(suggested) });
}
for (const [a, b] of expectations.never) {
  const { row } = rowFor(a!, b!);
  checks.push({ what: `"${a}" and "${b}" ${row ? "is a candidate, and shouldn't be" : "never a candidate"}`, ok: !row });
}
for (const [a, b] of expectations.related) {
  const { row } = rowFor(a!, b!);
  checks.push({ what: `"${a}" and "${b}" ${row?.verdict ? `judged ${row.verdict}` : row ? "not judged" : "not a candidate"}`, ok: !row || row.verdict === "related" || row.verdict === "different" });
}
console.log("\nAgainst docs/notes/duplicate-test-data.md:");
for (const check of checks) console.log(`${check.ok ? "ok  " : "MISS"} ${check.what}`);
console.log(`${checks.filter((c) => c.ok).length} of ${checks.length} met.`);
if (timings.length > 0) {
  const sorted = timings.map((timing) => timing.ms).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  console.log(`\n${timings.length} scans: median ${(median / 1000).toFixed(1)} s, slowest ${(sorted.at(-1)! / 1000).toFixed(1)} s, ${sorted.filter((ms) => ms <= 10_000).length} within 10 s.`);
}
if (values.out) writeFileSync(values.out, JSON.stringify({ rows, checks, timings }, null, 2));
await close();
