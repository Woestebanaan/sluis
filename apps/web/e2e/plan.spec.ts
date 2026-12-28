/** The Planning view (PLAN.md M20): a Gantt chart of the sample data, as on 10 February 2026. */
import type { APIRequestContext, Page } from "@playwright/test";
import { API, details, expect, field, test, toast } from "./support";

const search = (value: unknown) => encodeURIComponent(JSON.stringify(value));
const chart = (page: Page) => page.getByRole("grid", { name: "Planning" });
const bar = (page: Page, id: string) => page.locator(`[data-bar="${id}"]`);
const row = (page: Page, id: string) => page.locator(`[data-row="${id}"]`);
const arrow = (page: Page, from: string, to: string) => page.locator(`[data-arrow="${from} ${to}"]`);
const pathNote = (page: Page) => page.getByTestId("critical-path");
/** Picks what the view does with drafts: the Drafts row, last in the filter bar's Filter menu. */
async function draftsTo(page: Page, mode: "Show" | "Only" | "Hide") {
  await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("dialog", { name: "Filter" }).getByRole("radiogroup", { name: "Drafts in this view" }).getByRole("radio", { name: mode }).click();
  await page.keyboard.press("Escape");
}
/** Turns one of the chart's switches, under Options in its toolbar. */
async function turn(page: Page, name: string) {
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("switch", { name }).click();
  await page.keyboard.press("Escape");
}

test.use({ viewport: { width: 1600, height: 900 } });

const apply = (page: Page) => details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / });
const inTool = async (request: APIRequestContext, id: string) =>
  ((await (await request.get(`${API}/api/items/${encodeURIComponent(id)}`)).json()) as { item: { startDate?: string; endDate?: string } }).item;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Changes a date in the details: a click opens a calendar, a day in it saves, and Clear ("" here) takes the date away. */
async function setDate(page: Page, label: string, day: string) {
  await details(page).getByRole("button", { name: new RegExp(`^${label}: `) }).click();
  const calendar = page.getByRole("dialog", { name: label });
  if (day === "") {
    await calendar.getByRole("button", { name: "Clear" }).click();
  } else {
    const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
    // It opens on the date's own month, else the item's other date's, else today's: page to the month wanted.
    const shown = new Date(`1 ${await calendar.getByRole("grid").getAttribute("aria-label")}`);
    const months = (year - shown.getFullYear()) * 12 + (month - 1 - shown.getMonth());
    for (let step = 0; step < Math.abs(months); step++) await calendar.getByRole("button", { name: months > 0 ? "Go to the Next Month" : "Go to the Previous Month" }).click();
    await calendar
      .getByRole("grid", { name: `${MONTHS[month - 1]} ${year}` })
      .getByRole("button", { name: new RegExp(`, ${MONTHS[month - 1]} ${date}(st|nd|rd|th), ${year}`) })
      .click();
  }
  await expect(calendar).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  // The sample's dates are around February 2026, and the chart opens on today.
  await page.clock.setFixedTime(new Date("2026-02-10T09:00:00"));
});

test("the menu opens the chart: planned items as an outline with bars, on today", async ({ page }) => {
  await page.goto("/views/list");
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Planning" }).click();
  await expect(page).toHaveURL(/\/views\/plan$/);
  // Twelve of the sample's items are planned; the four under #140 are a level further down.
  await expect(page.getByText("12 shown")).toBeVisible();
  await expect(chart(page).locator('[data-row]:not([data-row^="rest:"])')).toHaveCount(12);
  // Under a row that's open, one more row for what isn't planned there (PLAN.md M21).
  await expect(row(page, "rest:jira:jira/SHOP-1")).toHaveText("Show 2 that aren't planned");
  await expect(row(page, "rest:ado:azureDevOps/101")).toHaveText("Show 1 that isn't planned");

  // A start and an end: a bar. Only an end: a diamond. Only a start: a bar that fades out.
  await expect(bar(page, "ado:azureDevOps/1207")).toHaveAttribute("data-kind", "bar");
  await expect(bar(page, "jira:jira/SHOP-21")).toHaveAttribute("data-kind", "milestone");
  await expect(bar(page, "ado:azureDevOps/140")).toHaveAttribute("data-kind", "open");
  // No dates of its own: its sprint's, hatched, and the bar says so.
  await expect(bar(page, "ado:azureDevOps/1232")).toHaveAttribute("data-kind", "sprint");
  await expect(bar(page, "ado:azureDevOps/1232")).toHaveAttribute("title", /From its sprint, Sprint 12/);
  // A parent without dates: a bracket over what's planned under it.
  await expect(bar(page, "ado:azureDevOps/100")).toHaveCount(0);
  await expect(page.locator('[data-bracket="ado:azureDevOps/100"]')).toHaveAttribute("title", /12 Jan 2026 to 27 Feb 2026/);
  await expect(row(page, "ado:azureDevOps/100")).toContainText("Online store");
  // Past its end and not done.
  await expect(bar(page, "ado:azureDevOps/1215")).toHaveAttribute("data-late", "");
  await expect(bar(page, "ado:azureDevOps/1207")).not.toHaveAttribute("data-late", "");
  await expect(bar(page, "ado:azureDevOps/1207")).toHaveAttribute("title", /2 Feb to 20 Feb \(19 days\)/);

  // Today is in sight, and so is this month in the header.
  await expect(page.getByTestId("plan-today")).toBeInViewport();
  await expect(chart(page).getByText("February 2026")).toBeVisible();
  // A bar starts on its day: #1207 starts on Monday 2 February, where the header's week does.
  const start = (await bar(page, "ado:azureDevOps/1207").boundingBox())!.x;
  const week = (await chart(page).getByText("2 Feb", { exact: true }).boundingBox())!.x;
  expect(Math.abs(start - week)).toBeLessThanOrEqual(1);
});

test("the sprints with dates are bands, a strip per project, and the switch turns them off", async ({ page }) => {
  await page.goto("/views/plan");
  await expect(page.locator('[data-sprint="ado:azureDevOps/Phoenix\\\\Sprint 12"]')).toHaveText("Sprint 12");
  await expect(page.locator('[data-sprint="jira:jira/37"]')).toHaveText("Sprint 37");
  await expect(page.locator('[data-sprint-band="jira:jira/37"]')).toHaveCount(1);
  await expect(chart(page).getByText("Sprints · Phoenix")).toBeVisible();
  // A sprint's band covers its days: Sprint 12 runs from 2 to 13 February, as #1232's bar does.
  const band = (await page.locator('[data-sprint-band="ado:azureDevOps/Phoenix\\\\Sprint 12"]').boundingBox())!;
  const planned = (await bar(page, "ado:azureDevOps/1232").boundingBox())!;
  expect(Math.abs(band.x - planned.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(band.width - planned.width)).toBeLessThanOrEqual(2);

  await turn(page, "Sprints");
  await expect(page).toHaveURL(/hideSprints=true/);
  await expect(page.locator("[data-sprint]")).toHaveCount(0);
  await expect(page.locator("[data-sprint-band]")).toHaveCount(0);
  // Only Jira in view: only Jira's strip.
  await page.goto(`/views/plan?query=${search({ sources: ["jira"] })}`);
  await expect(page.locator('[data-sprint="jira:jira/37"]')).toBeVisible();
  await expect(page.locator('[data-sprint="ado:azureDevOps/Phoenix\\\\Sprint 12"]')).toHaveCount(0);
});

test("the filter bar narrows the rows, and Only planned items lets the rest in", async ({ page }) => {
  await page.goto("/views/plan");
  await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("dialog", { name: "Filter" }).getByRole("option", { name: "Tool" }).click();
  await page.getByRole("dialog", { name: "Filter" }).getByRole("option", { name: "Jira" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/query=/);
  await expect(page.getByText("4 shown")).toBeVisible();
  await expect(row(page, "ado:azureDevOps/101")).toHaveCount(0);
  await expect(row(page, "jira:jira/SHOP-14")).toBeVisible();

  // Off: every Jira item, most without a bar.
  await turn(page, "Only planned items");
  await expect(page).toHaveURL(/allItems=true/);
  await expect(row(page, "jira:jira/SHOP-23")).toBeVisible();
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveCount(0);
  await expect(row(page, "jira:jira/SHOP-26")).toBeVisible();

  // The filters carry to the next view, as between the other views.
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "List" }).click();
  await expect(page).toHaveURL(/\/views\/list\?query=/);
});

test("with no planned item to chart, Options is still there to let the rest in", async ({ page }) => {
  await page.goto(`/views/plan?query=${search({ where: { not: { field: "planned", is: true } } })}`);
  await expect(page.getByText("No planned items match these filters")).toBeVisible();
  await turn(page, "Only planned items");
  await expect(page).toHaveURL(/allItems=true/);
  await expect(row(page, "jira:jira/SHOP-23")).toBeVisible();
});

test("Options stays open from one switch to the next, while the chart loads what the first one changed", async ({ page }) => {
  await page.goto("/views/plan");
  await expect(row(page, "jira:jira/SHOP-14")).toBeVisible();
  await page.getByRole("button", { name: "Options" }).click();
  await page.getByRole("switch", { name: "Only planned items" }).click();
  await expect(page).toHaveURL(/allItems=true/);
  await page.getByRole("switch", { name: "Sprints" }).click();
  await expect(page).toHaveURL(/hideSprints=true/);
  await expect(row(page, "jira:jira/SHOP-23")).toBeVisible();
});

test("rows open and close; a link to an item opens the outline down to its bar", async ({ page }) => {
  await page.goto("/views/plan");
  await expect(row(page, "ado:azureDevOps/1230")).toHaveCount(0);
  await row(page, "ado:azureDevOps/140").getByRole("button", { name: "Open what's under #140" }).click();
  await expect(bar(page, "ado:azureDevOps/1230")).toBeVisible();
  await row(page, "ado:azureDevOps/101").getByRole("button", { name: "Close what's under #101" }).click();
  await expect(row(page, "ado:azureDevOps/1207")).toHaveCount(0);
  // The deepest open level first (#140's), then the top level's.
  await page.getByRole("button", { name: "Collapse one level" }).click();
  await expect(row(page, "ado:azureDevOps/1230")).toHaveCount(0);
  await expect(row(page, "jira:jira/SHOP-14")).toBeVisible();
  await page.getByRole("button", { name: "Collapse one level" }).click();
  await expect(page.getByText("3 shown")).toBeVisible();
  await expect(page.getByRole("button", { name: "Collapse one level" })).toBeDisabled();
  await page.getByRole("button", { name: "Expand one level" }).click();
  await expect(row(page, "ado:azureDevOps/1207")).toBeVisible();

  // From a link: the levels down to it open, its bar is in sight and its details show.
  await page.goto("/views/plan?focus=ado:azureDevOps/1230");
  await expect(bar(page, "ado:azureDevOps/1230")).toBeInViewport();
  await expect(row(page, "ado:azureDevOps/1230")).toHaveAttribute("aria-selected", "true");
  await expect(details(page).getByRole("heading", { name: "Support iDEAL payment method" })).toBeVisible();
  // A click on a bar selects its item.
  await bar(page, "ado:azureDevOps/1220").click();
  await expect(page).toHaveURL(/focus=ado(%3A|:)azureDevOps(%2F|\/)1220/);
  await expect(details(page).getByRole("heading", { name: "Upgrade the payment SDK to version 5" })).toBeVisible();
});

test("what isn't planned or doesn't match shows anyway once it's opened, as an exception", async ({ page }) => {
  // An item without dates, from a link: it gets a row without a bar, and the filter bar says so.
  await page.goto("/views/plan?focus=jira:jira/SHOP-23");
  await expect(toast(page, "SHOP-23 isn't planned, or doesn't match the filters. Showing it anyway.")).toBeVisible();
  await expect(row(page, "jira:jira/SHOP-23")).toHaveAttribute("aria-selected", "true");
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveCount(0);
  await expect(row(page, "jira:jira/SHOP-23").getByLabel("Also showing")).toBeVisible();
  const also = page.getByRole("group", { name: "Filters" }).getByRole("button", { name: /Also showing/ });
  await expect(also).toHaveText(/Also showing\s*1/);
  await expect(row(page, "rest:jira:jira/SHOP-1")).toHaveText("Show 1 that isn't planned");

  // The rest of a row's children, from the row that stands for them.
  await row(page, "rest:ado:azureDevOps/101").getByRole("button").click();
  await expect(row(page, "ado:azureDevOps/1198")).toBeVisible();
  await expect(bar(page, "ado:azureDevOps/1198")).toHaveCount(0);
  await expect(row(page, "rest:ado:azureDevOps/101")).toHaveCount(0);
  await expect(also).toHaveText(/Also showing\s*2/);
  // What was open stays open.
  await expect(row(page, "jira:jira/SHOP-23")).toBeVisible();

  // With a filter on, the words are the filters'. #100 is there for #140, whose bug isn't planned.
  await page.goto(`/views/plan?query=${search({ sources: ["azure-devops"], kinds: ["feature", "bug"] })}`);
  await row(page, "ado:azureDevOps/140").getByRole("button", { name: "Show what's under #140, which doesn't match the filters" }).click();
  await expect(row(page, "ado:azureDevOps/1216")).toBeVisible();
  await expect(row(page, "ado:azureDevOps/1230")).toBeVisible();
});

test("blocking links are arrows, red when the blocked item starts before its blocker ends", async ({ page }) => {
  await page.goto("/views/plan");
  // #1220 ends on the 20th and #1211 starts on the 23rd: in order.
  await expect(arrow(page, "ado:azureDevOps/1220", "ado:azureDevOps/1211")).toHaveAttribute("data-tone", "plain");
  // #1215 ends on the 6th, after #1207 started on the 2nd.
  await expect(arrow(page, "ado:azureDevOps/1215", "ado:azureDevOps/1207")).toHaveAttribute("data-tone", "late");
  // The link this app keeps between the tools: SHOP-21 was due before #1220 ends.
  await expect(arrow(page, "ado:azureDevOps/1220", "jira:jira/SHOP-21")).toHaveAttribute("data-tone", "late");
  // No arrow to a row that isn't open, and none for a link that doesn't block.
  await expect(arrow(page, "ado:azureDevOps/1220", "ado:azureDevOps/1230")).toHaveCount(0);
  await expect(page.locator("[data-arrow]")).toHaveCount(4);
});

test("the critical path: the chain without room, to the last end or the selected item, in the Settings page's days", async ({ page }) => {
  await page.goto("/views/plan");
  await turn(page, "Critical path");
  await expect(page).toHaveURL(/criticalPath=true/);
  // In calendar days the weekend between #1220 and #1211 is room.
  await expect(pathNote(page)).toHaveText(/Nothing holds up “Refund API for partial refunds”.*counted in calendar days/);
  await expect(page.locator("[data-critical]")).toHaveCount(0);

  // The selected item's end instead: #1207 started before #1215, which blocks it, ends.
  await bar(page, "ado:azureDevOps/1207").click();
  await expect(pathNote(page)).toHaveText(/2 items decide when “Retry failed card payments automatically” ends, counted in calendar days/);
  await expect(bar(page, "ado:azureDevOps/1215")).toHaveAttribute("data-critical", "");
  await expect(bar(page, "ado:azureDevOps/1207")).toHaveAttribute("data-critical", "");
  await expect(bar(page, "ado:azureDevOps/1211")).not.toHaveAttribute("data-critical", "");
  await expect(arrow(page, "ado:azureDevOps/1215", "ado:azureDevOps/1207")).toHaveAttribute("data-tone", "critical");
  await expect(bar(page, "ado:azureDevOps/1215")).toHaveAttribute("title", /5 days too late for what it blocks/);

  // Settings, Planning: working days. A Friday's end and a Monday's start leave no room.
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Planning" }).click();
  const planning = page.getByRole("region", { name: "Planning" });
  await expect(planning.getByRole("radio", { name: "Calendar days" })).toBeChecked();
  await planning.getByRole("radio", { name: "Working days" }).click();
  await expect(planning.getByText(/Holidays aren't known/)).toBeVisible();
  // A setting, saved as it's chosen.
  await expect(planning.getByRole("status")).toHaveText("Saved.");
  await page.goto("/views/plan?criticalPath=true");
  await expect(pathNote(page)).toHaveText(/2 items decide when “Refund API for partial refunds” ends, counted in working days/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-critical", "");
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /No room: any delay moves the end/);
  await expect(arrow(page, "ado:azureDevOps/1220", "ado:azureDevOps/1211")).toHaveAttribute("data-tone", "critical");
  // Kept in settings.jsonc, for the app.
  await page.reload();
  await expect(pathNote(page)).toHaveText(/counted in working days/);
});

test("the critical path says when nothing in view blocks anything, and opens rows that hold the path", async ({ page }) => {
  await page.goto(`/views/plan?criticalPath=true&query=${search({ kinds: ["epic"] })}`);
  await expect(pathNote(page)).toHaveText("No blocking links between the planned items in view, so there's no path to show.");

  // The path to #1230 runs through #1220; #1230 sits under #140, which isn't open.
  // (An address without filters would get the last ones back, so this one says "none".)
  await page.goto(`/views/plan?criticalPath=true&focus=ado:azureDevOps/1230&query=${search({})}`);
  await expect(pathNote(page)).toHaveText(/2 items decide when “Support iDEAL payment method” ends/);
  await expect(bar(page, "ado:azureDevOps/1230")).toHaveAttribute("data-critical", "");
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-critical", "");
});

test("the zoom is in the address, and keeps the same days in the middle", async ({ page }) => {
  await page.goto("/views/plan");
  await expect(chart(page)).toHaveAttribute("data-zoom", "month");
  const before = (await bar(page, "ado:azureDevOps/1207").boundingBox())!.width;
  await page.getByRole("radio", { name: "Week" }).click();
  await expect(page).toHaveURL(/zoom=week/);
  await expect(chart(page)).toHaveAttribute("data-zoom", "week");
  // Three times as wide a day: 36 px for 12.
  await expect.poll(async () => Math.round(((await bar(page, "ado:azureDevOps/1207").boundingBox())?.width ?? 0) / before)).toBe(3);
  await expect(page.getByTestId("plan-today")).toBeInViewport();
  await expect(chart(page).getByText("T 10", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Quarter" }).click();
  await expect(chart(page).getByText("Q1 2026")).toBeVisible();
  await expect(page.getByTestId("plan-today")).toBeInViewport();
  // Month is the first look, so it leaves the address.
  await page.getByRole("radio", { name: "Month" }).click();
  await expect(page).not.toHaveURL(/zoom=/);
  // Today brings the chart back after scrolling away.
  await chart(page).evaluate((element) => element.scrollTo({ left: 0 }));
  await expect(page.getByTestId("plan-today")).not.toBeInViewport();
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByTestId("plan-today")).toBeInViewport();
});

test("the outline stays put while the chart scrolls sideways", async ({ page }) => {
  await page.goto("/views/plan");
  const title = row(page, "ado:azureDevOps/1207").getByRole("button", { name: "Retry failed card payments automatically", exact: true });
  const before = (await title.boundingBox())!.x;
  await chart(page).evaluate((element) => element.scrollBy({ left: 900 }));
  await expect(chart(page).getByText("May 2026")).toBeVisible();
  expect((await title.boundingBox())!.x).toBe(before);
  // The bars moved under it, out of sight, not over it.
  await expect(title).toBeVisible();
});

test("the command menu opens Planning", async ({ page }) => {
  await page.goto("/views/list");
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "Planning" }).click();
  await expect(page).toHaveURL(/\/views\/plan/);
  await expect(chart(page)).toBeVisible();
});

test("a date changes in the details, draft first: the bar follows, and Apply sends it to the tool", async ({ page, request }) => {
  await page.goto("/views/plan?focus=ado:azureDevOps/1220");
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /9 Feb to 20 Feb \(12 days\)/);
  await setDate(page, "Target date", "2026-03-06");

  // A draft: the field says what the tool has, the bar is as long as it would be, outlined as a draft.
  await expect(field(page, "endDate")).toHaveAttribute("data-drafted", "");
  await expect(field(page, "endDate").locator("dd")).toHaveAttribute("title", /^Azure DevOps has: Feb 20, 2026\. Drafted by you/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /9 Feb to 6 Mar \(26 days\)/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-draft", "");
  expect(await inTool(request, "ado:azureDevOps/1220")).toMatchObject({ startDate: "2026-02-09", endDate: "2026-02-20" });
  // #1211, which it blocks, starts on 23 February: now before its blocker ends.
  await expect(arrow(page, "ado:azureDevOps/1220", "ado:azureDevOps/1211")).toHaveAttribute("data-tone", "late");

  // A start after the end is refused, and nothing changes.
  await setDate(page, "Start date", "2026-04-01");
  await expect(toast(page, /The start date \(1 Apr 2026\) would be after the target date \(6 Mar 2026\)/)).toBeVisible();
  await expect(field(page, "startDate")).not.toHaveAttribute("data-drafted");

  await apply(page).click();
  await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
  await expect(bar(page, "ado:azureDevOps/1220")).not.toHaveAttribute("data-draft");
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /9 Feb to 6 Mar/);
  expect(await inTool(request, "ado:azureDevOps/1220")).toMatchObject({ startDate: "2026-02-09", endDate: "2026-03-06" });
});

test("a date's calendar opens on its day, with weeks from Monday; Escape changes nothing, and the keyboard picks a day", async ({ page }) => {
  await page.goto("/views/plan?focus=ado:azureDevOps/1220");
  const date = details(page).getByRole("button", { name: /^Target date: / });
  await expect(date).toHaveAccessibleName("Target date: Feb 20, 2026");
  await date.click();
  const calendar = page.getByRole("dialog", { name: "Target date" });
  await expect(calendar.getByRole("grid", { name: "February 2026" })).toBeVisible();
  // The weekday row is hidden from a screen reader (each day says its own), so it's read as text.
  await expect(calendar.locator("thead th").first()).toHaveText("Mo");
  // The day it has is where the arrow keys start from.
  await expect(calendar.getByRole("button", { name: /February 20th, 2026, selected/ })).toBeFocused();

  // Escape closes the calendar only: the date and the details stay as they were.
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  await expect(details(page)).toHaveAttribute("data-state", "expanded");
  await expect(date).toBeFocused();
  await expect(field(page, "endDate")).not.toHaveAttribute("data-drafted");

  // A click on the day it already has changes nothing either.
  await date.click();
  await calendar.getByRole("button", { name: /February 20th, 2026, selected/ }).click();
  await expect(calendar).toBeHidden();
  await expect(field(page, "endDate")).not.toHaveAttribute("data-drafted");

  // By keyboard: Enter opens it, an arrow moves a week on, Enter picks.
  await date.press("Enter");
  await expect(calendar.getByRole("button", { name: /February 20th, 2026, selected/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(calendar.getByRole("button", { name: /February 27th, 2026/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(calendar).toBeHidden();
  await expect(date).toHaveAccessibleName("Target date: Feb 27, 2026");
  await expect(field(page, "endDate")).toHaveAttribute("data-drafted", "");
});

test("an item without dates gets them in the details, and a cleared date leaves its bar", async ({ page, request }) => {
  await page.goto(`/views/plan?allItems=true&focus=jira:jira/SHOP-23`);
  await expect(row(page, "jira:jira/SHOP-23")).toBeVisible();
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveCount(0);
  // With no date there's nothing to clear.
  await details(page).getByRole("button", { name: "Due date: None" }).click();
  await expect(page.getByRole("dialog", { name: "Due date" }).getByRole("grid")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Due date" }).getByRole("button", { name: "Clear" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await setDate(page, "Due date", "2026-02-18");
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveAttribute("data-kind", "milestone");
  // The start's calendar opens where the end is, not on today.
  await details(page).getByRole("button", { name: "Start date: None" }).click();
  await expect(page.getByRole("dialog", { name: "Start date" }).getByRole("grid", { name: "February 2026" })).toBeVisible();
  await page.keyboard.press("Escape");
  await setDate(page, "Start date", "2026-02-11");
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveAttribute("data-kind", "bar");
  await apply(page).click();
  await expect(toast(page, "Changed in Jira")).toBeVisible();
  expect(await inTool(request, "jira:jira/SHOP-23")).toMatchObject({ startDate: "2026-02-11", endDate: "2026-02-18" });

  // Emptied, the date is cleared.
  await setDate(page, "Start date", "");
  await expect(field(page, "startDate")).toHaveAttribute("data-drafted", "");
  await expect(bar(page, "jira:jira/SHOP-23")).toHaveAttribute("data-kind", "milestone");
  await apply(page).click();
  // The first apply's toast may still be showing, so this waits for the tool itself.
  await expect.poll(async () => (await inTool(request, "jira:jira/SHOP-23")).startDate).toBeUndefined();
  await expect(field(page, "startDate")).not.toHaveAttribute("data-drafted");
});

/** Drags from a point on a bar, `days` days sideways at the month zoom (12 px a day). */
async function dragBar(page: Page, id: string, at: "middle" | "start" | "end", days: number, release = true) {
  const box = (await bar(page, id).boundingBox())!;
  const x = at === "middle" ? box.x + box.width / 2 : at === "start" ? box.x + 2 : box.x + box.width - 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + days * 12, y, { steps: 6 });
  if (release) await page.mouse.up();
}
const drafts = async (request: APIRequestContext) =>
  ((await (await request.get(`${API}/api/drafts`)).json()) as { drafts: { op: { itemId?: string; fields?: Record<string, unknown> } }[] }).drafts.map((draft) => draft.op);

test("dragging a bar drafts new dates: it moves at once, its old place stays faint, and the toast applies it", async ({ page, request }) => {
  await page.goto("/views/plan");
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-draggable", "");
  // A week later, and the dates it would get show while it's held.
  await dragBar(page, "ado:azureDevOps/1220", "middle", 7, false);
  await expect(row(page, "ado:azureDevOps/1220").getByRole("status")).toHaveText("16 Feb to 27 Feb");
  await page.mouse.up();

  await expect(toast(page, "Saved as a draft")).toBeVisible();
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /16 Feb to 27 Feb \(12 days\)/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-draft", "");
  // Where it was, faint, a week to the left.
  const was = (await page.locator('[data-was="ado:azureDevOps/1220"]').boundingBox())!;
  const now = (await bar(page, "ado:azureDevOps/1220").boundingBox())!;
  expect(Math.round(now.x - was.x)).toBe(84);
  expect(await drafts(request)).toEqual([expect.objectContaining({ itemId: "ado:azureDevOps/1220", fields: { startDate: "2026-02-16", endDate: "2026-02-27" } })]);
  expect(await inTool(request, "ado:azureDevOps/1220")).toMatchObject({ startDate: "2026-02-09", endDate: "2026-02-20" });
  // The drag didn't select it, and it doesn't move again while its draft waits.
  await expect(page).not.toHaveURL(/focus=/);
  await expect(bar(page, "ado:azureDevOps/1220")).not.toHaveAttribute("data-draggable");

  await toast(page, "Saved as a draft").getByRole("button", { name: "Apply" }).click();
  await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
  expect(await inTool(request, "ado:azureDevOps/1220")).toMatchObject({ startDate: "2026-02-16", endDate: "2026-02-27" });
  await expect(bar(page, "ado:azureDevOps/1220")).not.toHaveAttribute("data-draft");
  await expect(page.locator('[data-was="ado:azureDevOps/1220"]')).toHaveCount(0);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-draggable", "");
});

test("dragging an end changes one date, a diamond moves its day, and what isn't the item's own doesn't drag", async ({ page, request }) => {
  await page.goto("/views/plan");
  // #1211's end, three days earlier; then SHOP-14's start, two days later.
  await dragBar(page, "ado:azureDevOps/1211", "end", -3);
  await expect(bar(page, "ado:azureDevOps/1211")).toHaveAttribute("title", /23 Feb to 3 Mar/);
  await dragBar(page, "jira:jira/SHOP-14", "start", 2);
  await expect(bar(page, "jira:jira/SHOP-14")).toHaveAttribute("title", /4 Feb to 13 Feb/);
  // An end can't pass the start: SHOP-15's end dragged far left leaves a bar of a day.
  await dragBar(page, "jira:jira/SHOP-15", "end", -40);
  await expect(bar(page, "jira:jira/SHOP-15")).toHaveAttribute("title", /19 Jan to 19 Jan \(1 day\)/);
  // Only an end: the diamond moves.
  await dragBar(page, "jira:jira/SHOP-21", "middle", 5);
  await expect(bar(page, "jira:jira/SHOP-21")).toHaveAttribute("title", /Ends 11 Feb/);
  await expect.poll(async () => (await drafts(request)).map((op) => [op.itemId, op.fields])).toEqual([
    ["ado:azureDevOps/1211", { endDate: "2026-03-03" }],
    ["jira:jira/SHOP-14", { startDate: "2026-02-04" }],
    ["jira:jira/SHOP-15", { endDate: "2026-01-19" }],
    ["jira:jira/SHOP-21", { endDate: "2026-02-11" }],
  ]);

  // A bar drawn from its sprint isn't the item's own to move, and a click without a drag still selects.
  await expect(bar(page, "ado:azureDevOps/1232")).not.toHaveAttribute("data-draggable");
  await bar(page, "ado:azureDevOps/1207").click();
  await expect(page).toHaveURL(/focus=ado(%3A|:)azureDevOps(%2F|\/)1207/);
  expect((await drafts(request)).length).toBe(4);
});

test("with drafts shown, the critical path counts a dragged bar's dates before they're applied", async ({ page }) => {
  await page.goto("/views/plan?criticalPath=true");
  // #1220 ends on Friday the 20th, #1211 starts on Monday the 23rd: two days of room.
  await expect(pathNote(page)).toHaveText(/Nothing holds up “Refund API for partial refunds”/);
  await dragBar(page, "ado:azureDevOps/1220", "end", 2);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /9 Feb to 22 Feb/);
  await expect(pathNote(page)).toHaveText(/2 items decide when “Refund API for partial refunds” ends/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("data-critical", "");
  // With drafts off, the path is the tools' own again.
  await draftsTo(page, "Hide");
  await expect(pathNote(page)).toHaveText(/Nothing holds up “Refund API for partial refunds”/);
  await expect(bar(page, "ado:azureDevOps/1220")).toHaveAttribute("title", /9 Feb to 20 Feb/);
});
