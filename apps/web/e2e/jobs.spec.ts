/**
 * The worker's jobs on the Settings page (PLAN.md section 12): each with its icon, when it runs,
 * how its last run went, Run now, the scan of every open item with how far it got and Stop, and
 * the three schedules, each a setting changed in place and saved by itself (milestone 28). And the activity: which job
 * found a change in the tool and who made it, and the activity page's search. The e2e api fakes the
 * job queue the way the worker records runs (apps/api/src/e2e-server.ts).
 */
import type { Page } from "@playwright/test";
import { API, details, expect, test } from "./support";

const jobsCard = (page: Page) => page.getByRole("region", { name: "Background jobs" });
const job = (page: Page, key: string) => jobsCard(page).locator(`[data-job="${key}"]`);

test.describe("the background jobs on the Settings page", () => {
  test("lists every job with its icon, what it does, when it runs and how its last run went", async ({ page }) => {
    await page.goto("/settings?section=jobs");
    const card = jobsCard(page);
    await expect(card.getByRole("region", { name: "On a schedule" }).locator("[data-job]")).toHaveCount(3);
    await expect(card.getByRole("region", { name: "After a sync" }).locator("[data-job]")).toHaveCount(3);
    await expect(card.getByRole("region", { name: "When asked" }).locator("[data-job]")).toHaveCount(3);

    await expect(job(page, "poll")).toContainText("Sync changes");
    await expect(job(page, "poll")).toContainText(/Last run [23] min ago, took 2 s: Read 3, changed 1\./);
    await expect(job(page, "poll").getByRole("combobox", { name: "How often the sync reads what changed" })).toHaveText("Every 2 minutes");
    await expect(job(page, "poll")).toContainText(/Next run (within a minute|in [12] min)\./);
    await expect(job(page, "full")).toContainText("Nightly full sync");
    await expect(job(page, "full").getByLabel("Every night at")).toHaveValue("02:00");
    await expect(job(page, "full")).toContainText("Europe/Amsterdam");
    await expect(job(page, "full")).toContainText("took 1 min 34 s: Read 42, changed 2, removed 1.");
    await expect(job(page, "notifyDaily").getByLabel("Every day at")).toHaveValue("09:00");
    await expect(job(page, "notifyDaily")).toContainText("No run recorded yet.");
    await expect(job(page, "placements")).toContainText("After a sync that changed something.");
    await expect(job(page, "placements")).toContainText("28 cards on 2 boards.");

    // The nightly sync's arrows carry a moon, the daily check's a sun: two signs more than the sync of changes'.
    await expect(job(page, "full").locator("[data-slot=item-media] svg")).toHaveCount(2);
    await expect(job(page, "notifyDaily").locator("[data-slot=item-media] svg")).toHaveCount(2);
    await expect(job(page, "poll").locator("[data-slot=item-media] svg")).toHaveCount(1);

    // A scan is of one item and a notification is about something: neither starts from here. Every open item's scan does.
    await expect(job(page, "scanItem").getByRole("button", { name: /Run/ })).toHaveCount(0);
    await expect(job(page, "notify").getByRole("button", { name: /Run/ })).toHaveCount(0);
    await expect(job(page, "scanAll").getByRole("button", { name: "Run Scan every open item now" })).toBeEnabled();
    await expect(job(page, "scanAll")).toContainText("A scan you start on an item goes first");
  });

  test("the scan of every open item says how far it got while it runs, and Stop ends it after the item it's on", async ({ page }) => {
    await page.goto("/settings?section=jobs");
    const scan = job(page, "scanAll");
    await scan.getByRole("button", { name: "Run Scan every open item now" }).click();
    await expect(scan.getByText("Running", { exact: true })).toBeVisible();
    await expect(scan).toContainText(/Running since .+, for .+: [1-9]\d* of 21 open items scanned\./);
    // While it runs, Stop takes Run now's place.
    await expect(scan.getByRole("button", { name: "Run Scan every open item now" })).toHaveCount(0);
    await scan.getByRole("button", { name: "Stop Scan every open item" }).click();
    await expect(scan).toContainText(/Last run just now, took \d+ s: Stopped after \d+ of 21 open items\. 13 open items have possible duplicates\./);
    await expect(scan.getByRole("button", { name: "Run Scan every open item now" })).toBeEnabled();
  });

  test("Run now queues a job, shows it waiting and running, then how it went", async ({ page }) => {
    await page.goto("/settings?section=jobs");
    const full = job(page, "full");
    await full.getByRole("button", { name: "Run Nightly full sync now" }).click();
    await expect(full.getByText("Running", { exact: true })).toBeVisible();
    await expect(full.getByRole("button", { name: "Run Nightly full sync now" })).toBeDisabled();
    await expect(full).toContainText(/Running since .+, for/);
    await expect(full).toContainText(/Last run just now, took [23] s: Read 3, changed 0\./);
    await expect(full.getByRole("button", { name: "Run Nightly full sync now" })).toBeEnabled();
  });

  test("a run that failed says why and when it's tried again, and Run now doesn't wait for that", async ({ page, request }) => {
    expect((await request.post(`${API}/__test/failed-full-sync`, { data: { problem: "The issue types of acme/1 couldn't be read." } })).ok()).toBe(true);
    await page.goto("/settings?section=jobs");
    const full = job(page, "full");
    await expect(full).toContainText("Last run failed just now: The issue types of acme/1 couldn't be read.");
    await expect(full).toContainText(/Tries again by itself in [45] min\./);
    await expect(full.getByText("Waiting", { exact: true })).toHaveCount(0);
    await full.getByRole("button", { name: "Run Nightly full sync now" }).click();
    await expect(full.getByText("Running", { exact: true })).toBeVisible();
    await expect(full).toContainText(/Last run just now, took [23] s: Read 3, changed 0\./);
  });

  test("a schedule is changed in place, saved as it's changed, and goes to the job queue", async ({ page, request }) => {
    const taken = async () => ((await (await request.get(`${API}/__test/schedules-taken`)).json()) as { count: number }).count;
    const file = async () => JSON.parse(((await (await request.get(`${API}/__test/settings-file`)).json()) as { text: string }).text) as Record<string, unknown>;
    const before = await taken();
    await page.goto("/settings?section=jobs");
    // No Save button: each is a setting, saved by itself.
    await expect(jobsCard(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);

    const every = job(page, "poll").getByRole("combobox", { name: "How often the sync reads what changed" });
    await every.click();
    await page.getByRole("option", { name: "Every 10 minutes" }).click();
    await expect(every).toHaveText("Every 10 minutes");
    await expect(job(page, "poll").getByRole("status")).toHaveText("Saved.");
    await expect.poll(taken).toBe(before + 1);
    expect((await file())["jobs.syncChanges.everyMinutes"]).toBe(10);

    // A time is saved when I leave its field, or press Enter; Escape puts back what was there.
    const night = job(page, "full").getByLabel("Every night at");
    await night.fill("04:45");
    await night.press("Escape");
    await expect(night).toHaveValue("02:00");
    await night.fill("02:30");
    await night.press("Enter");
    await expect(job(page, "full").getByRole("status")).toHaveText("Saved.");
    await expect.poll(taken).toBe(before + 2);
    expect((await file())["jobs.fullSync.at"]).toBe("02:30");

    await job(page, "notifyDaily").getByRole("switch", { name: "Daily check on a schedule" }).click();
    await expect(job(page, "notifyDaily").getByRole("switch", { name: "Daily check on a schedule" })).not.toBeChecked();
    await expect(job(page, "notifyDaily").getByLabel("Every day at")).toBeDisabled();
    await expect(job(page, "notifyDaily")).not.toContainText("Next run");
    await expect.poll(taken).toBe(before + 3);
    expect((await file())["jobs.dailyCheck.enabled"]).toBe(false);

    await page.reload();
    await expect(job(page, "full").getByLabel("Every night at")).toHaveValue("02:30");
    await expect(job(page, "notifyDaily").getByRole("switch", { name: "Daily check on a schedule" })).not.toBeChecked();
    await expect(job(page, "poll").getByRole("combobox", { name: "How often the sync reads what changed" })).toHaveText("Every 10 minutes");

    // Back at what it is by default, the line is out of the file again.
    await job(page, "poll").getByRole("combobox", { name: "How often the sync reads what changed" }).click();
    await page.getByRole("option", { name: "Every 2 minutes" }).click();
    await expect.poll(async () => Object.hasOwn(await file(), "jobs.syncChanges.everyMinutes")).toBe(false);
  });
});

test.describe("the activity", () => {
  test("says which job found a change in the tool, and who made it", async ({ page, request }) => {
    expect((await request.post(`${API}/__test/synced-change`, { data: { itemId: "ado:azureDevOps/1207", title: "Retry failed card payments twice", by: "Jan de Vries", job: "poll" } })).ok()).toBe(true);
    await page.goto("/activity");
    const newest = page.getByRole("listitem").filter({ hasText: "Retry failed card payments twice" }).first();
    await expect(newest).toContainText("Changed in Azure DevOps by Jan de Vries");
    await expect(newest).toContainText("Title: Retry failed card payments automatically → Retry failed card payments twice");
    await expect(newest.getByRole("img", { name: "Found by the sync of changes" })).toBeVisible();
    // The sample data is what the first nightly full sync stored, with its moon.
    const first = page.getByRole("listitem").filter({ hasText: "First seen by the sync" }).first();
    await expect(first.getByRole("img", { name: "Found by the nightly full sync" })).toBeVisible();
    await expect(first.getByRole("img", { name: "Found by the nightly full sync" }).locator("svg")).toHaveCount(2);

    // The item's own activity in its details says the same.
    await newest.getByRole("link").first().click();
    await details(page).getByRole("tab", { name: "Activity", exact: true }).click();
    const own = details(page).getByRole("listitem").first();
    await expect(own).toContainText("Changed in Azure DevOps by Jan de Vries");
    await expect(own.getByRole("img", { name: "Found by the sync of changes" })).toBeVisible();
    // The search is the activity page's own.
    await expect(details(page).getByRole("searchbox")).toHaveCount(0);
  });

  test("the activity page's search keeps what happened to the items whose id or title it names", async ({ page }) => {
    await page.goto("/activity");
    const entries = page.locator("[role=listitem]");
    await expect(entries).toHaveCount(24);
    const search = page.getByRole("searchbox", { name: "Filter the activity by an item's id or title" });
    await search.fill("coupon");
    await expect(entries).toHaveCount(3);
    await expect(entries.filter({ hasText: /coupon/i })).toHaveCount(3);

    await search.fill("#1207");
    await expect(entries).toHaveCount(1);
    await expect(entries.first()).toContainText("Retry failed card payments automatically");
    await search.fill("SHOP-1");
    await expect(entries).toHaveCount(4);

    await search.fill("no such thing anywhere");
    await expect(page.getByText("Nothing found")).toBeVisible();

    await page.getByRole("button", { name: "Clear the filter" }).click();
    await expect(search).toHaveValue("");
    await expect(entries).toHaveCount(24);
    await search.fill("coupon");
    await expect(entries).toHaveCount(3);
    await search.press("Escape");
    await expect(entries).toHaveCount(24);
  });
});
