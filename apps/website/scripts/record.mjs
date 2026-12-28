/**
 * Records the product page's clips (PLAN.md section 15, "The product page"): the real web app in
 * a browser, on the browser tests' sample data and scripted model (apps/web/playwright.config.ts
 * starts the same servers), driven by a pointer that's drawn into the page. Writes a WebM and a
 * still for each clip to public/clips. No clip shows a real tool, person or token.
 *
 * README.md in this folder says how to run it. FFMPEG names ffmpeg's program, which has to have
 * libvpx-vp9, and CHROMIUM a browser other than Playwright's own. Name clips to record only those.
 */
/* global window, document, performance, setTimeout, addEventListener */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const WEB = "http://127.0.0.1:14173";
const API = "http://127.0.0.1:18080";
const OUT = path.resolve(import.meta.dirname, "../public/clips");
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
/** The window the app is recorded in, in CSS pixels, at twice the pixels. */
const WINDOW = { width: 1200, height: 750 };
/** sluis names a Mac's keys on a Mac. */
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
/**
 * How much slower everything goes while it's recorded: at twice the pixels the browser draws some
 * ten frames a second. The pointer, the page's timers and its animations are all slowed by this,
 * and the video plays that much faster, at 30 a second.
 */
const SLOWER = 3;
const wait = (ms) => new Promise((done) => setTimeout(done, ms * SLOWER));

/** The page's own clock, slowed: what waits, repeats or eases by it takes that much longer. */
function slowDown(slower) {
  const { setTimeout: later, setInterval: every, requestAnimationFrame: nextFrame } = window;
  const now = performance.now.bind(performance);
  window.setTimeout = (run, ms = 0, ...rest) => later(run, ms * slower, ...rest);
  window.setInterval = (run, ms = 0, ...rest) => every(run, ms * slower, ...rest);
  performance.now = () => now() / slower;
  window.requestAnimationFrame = (draw) => nextFrame((at) => draw(at / slower));
}

/** A pointer drawn over the page, since a recording has none: it follows the mouse and shrinks while pressed. */
function drawPointer() {
  const add = () => {
    const pointer = document.createElement("div");
    pointer.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:24px;height:24px;transform:translate(-50px,-50px)";
    pointer.innerHTML =
      '<svg width="24" height="24" viewBox="0 0 24 24" style="transform-origin:4px 3px;transition:transform .12s"><path d="M4 2.5v16.2l4.3-4 2.7 6.2 2.9-1.3-2.7-6h6z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.append(pointer);
    addEventListener("pointermove", (event) => (pointer.style.transform = `translate(${event.clientX - 4}px,${event.clientY - 3}px)`), true);
    addEventListener("pointerdown", () => (pointer.firstElementChild.style.transform = "scale(.8)"), true);
    addEventListener("pointerup", () => (pointer.firstElementChild.style.transform = ""), true);
  };
  if (document.documentElement) add();
  else addEventListener("DOMContentLoaded", add);
}

/** Moves, clicks and types at a pace a person can follow. */
function handOn(page) {
  let at = { x: 700, y: 480 };
  const to = async (target, { ms = 650, dx = 0, dy = 0 } = {}) => {
    let point = target;
    if (typeof target.boundingBox === "function") {
      await target.waitFor();
      const box = await target.boundingBox();
      point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    const end = { x: point.x + dx, y: point.y + dy };
    const from = at;
    const started = performance.now();
    for (let part = 0; part < 1; ) {
      part = Math.min(1, (performance.now() - started) / (ms * SLOWER));
      const eased = part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2;
      await page.mouse.move(from.x + (end.x - from.x) * eased, from.y + (end.y - from.y) * eased);
      await wait(12);
    }
    at = end;
  };
  return {
    to,
    place: async (x, y) => {
      at = { x, y };
      await page.mouse.move(x, y);
    },
    click: async (target, options) => {
      await to(target, options);
      await wait(120);
      await page.mouse.down();
      await wait(90);
      await page.mouse.up();
    },
    drag: async (target, end, { ms = 1300, ...options } = {}) => {
      await to(target, options);
      await wait(200);
      await page.mouse.down();
      await wait(150);
      await to(end, { ms });
      await wait(450);
      await page.mouse.up();
    },
    type: (text) => page.keyboard.type(text, { delay: 55 * SLOWER }),
  };
}

const details = (page) => page.getByRole("complementary", { name: "Work item details" });
const agent = (page) => page.getByRole("complementary", { name: "Agent" });
const terminal = (page) => page.getByTestId("terminal-screen");
const bar = (page, id) => page.locator(`[data-bar="${id}"]`);
const applyInToast = (page) => page.locator('[data-slot="toast"]').getByRole("button", { name: "Apply" }).first();
const box = async (locator) => {
  await locator.waitFor();
  return locator.boundingBox();
};
/** Chooses a value of a field in the details, from its list. */
async function choose(page, hand, name, value) {
  await hand.click(details(page).getByRole("combobox", { name }));
  await wait(350);
  await hand.click(page.getByRole("option", { name: value, exact: true }), { ms: 450 });
}

/** Terminals on, on the browser tests' pretend cluster. */
async function terminalsOn(page) {
  const pods = [{ name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "internet", addresses: [] }];
  const set = { "terminals.clusters.contexts": [{ name: "sluis-pretend", server: "https://pretend.example.com:6443" }], "terminals.pods": pods };
  const answer = await page.request.patch(`${API}/api/settings`, { data: { set } });
  if (!answer.ok()) throw new Error(`Couldn't switch the pretend cluster on: ${await answer.text()}`);
}

const setting = (page, id) => page.locator(`[data-setting="${id}"]`);
/** Fills one setting in by hand and saves it with Enter. */
async function fillIn(page, hand, id, text) {
  await hand.click(setting(page, id).getByRole("textbox").first(), { ms: 550 });
  await hand.type(text);
  await wait(200);
  await page.keyboard.press("Enter");
  await wait(500);
}
/** settings.jsonc without the lines that start with one of these. */
async function without(page, ...starts) {
  const { lines } = await (await page.request.get(`${API}/__test/settings-file`)).json();
  const kept = Object.fromEntries(Object.entries(lines).filter(([id]) => !starts.some((start) => id.startsWith(start))));
  const answer = await page.request.post(`${API}/__test/settings-file`, { data: { text: JSON.stringify(kept) } });
  if (!answer.ok()) throw new Error(`Couldn't write the settings: ${await answer.text()}`);
}
/** As a sluis that reads real tools: the settings page says over every part when it's on sample data. */
async function asOnRealTools(page) {
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), sampleData: false } });
  });
}

/**
 * Each clip: where it starts, what's ready before the recording, and what's done in it. `only`
 * is the part of the window it shows, as the element that part is, and `width` the video's width
 * in pixels.
 */
const CLIPS = {
  graph: {
    start: "/views/graph",
    width: 1600,
    from: { x: 1000, y: 330 },
    play: async (page, hand) => {
      await wait(700);
      // Along the canvas, from Jira's items to Azure DevOps's, over the links between them.
      await hand.drag({ x: 1010, y: 148 }, { x: 450, y: 148 }, { ms: 1900 });
      await wait(700);
      await hand.click(page.locator('.react-flow__node[data-id="ado:azureDevOps/1207"]'), { ms: 900 });
      await wait(2600);
    },
  },
  board: {
    start: "/views/board",
    width: 1600,
    from: { x: 520, y: 560 },
    play: async (page, hand) => {
      await wait(500);
      await hand.drag(page.getByText("Expired coupons still give a discount").first(), { x: 720, y: 190 });
      await wait(3000);
    },
  },
  list: {
    start: "/views/list",
    width: 1600,
    play: async (page, hand) => {
      await wait(500);
      await hand.click(page.getByRole("combobox", { name: "Group by" }));
      await wait(500);
      await hand.click(page.getByRole("option", { name: "Assignee" }), { ms: 450 });
      await wait(900);
      // The first group is what nobody has: closed, the people's are in view.
      await hand.click(page.locator("[data-group]").first().getByRole("button"), { ms: 900 });
      await wait(2200);
    },
  },
  plan: {
    start: "/views/plan",
    width: 1600,
    from: { x: 860, y: 620 },
    play: async (page, hand) => {
      const at = await box(bar(page, "ado:azureDevOps/1220"));
      const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      await wait(500);
      // Three weeks later: past the start of what it blocks, whose arrow turns red.
      await hand.drag(middle, { x: middle.x + 252, y: middle.y }, { ms: 1800 });
      await wait(1500);
      await hand.click(applyInToast(page), { ms: 800 });
      await wait(2200);
    },
  },
  draft: {
    start: "/views/list?focus=jira:jira/SHOP-14",
    width: 1600,
    from: { x: 640, y: 470 },
    play: async (page, hand) => {
      await wait(500);
      await choose(page, hand, "Status", "In Progress");
      await wait(900);
      await choose(page, hand, "Priority", "High");
      await wait(1300);
      await hand.click(details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / }), { ms: 900 });
      await wait(2600);
    },
  },
  duplicates: {
    start: "/views/list?focus=jira:jira/SHOP-14",
    width: 896,
    only: details,
    from: { x: 1000, y: 720 },
    before: async (page) => {
      // The scripted judge has one reason for every pair: this is what a model's reads like.
      const data = { pairId: "ado:azureDevOps/1231~jira:jira/SHOP-14", verdict: "duplicate", confidence: 0.93, reason: "Both show the expected delivery date in the cart." };
      await page.request.post(`${API}/__test/verdict`, { data });
    },
    play: async (page, hand) => {
      await wait(900);
      await hand.click(details(page).getByRole("tab", { name: "Links" }), { ms: 900 });
      await wait(1900);
      await hand.click(details(page).locator('[data-pair="ado:azureDevOps/1231~jira:jira/SHOP-14"]').getByRole("button", { name: "Same work" }), { ms: 900 });
      await wait(3000);
    },
  },
  agent: {
    start: "/views/list",
    width: 784,
    only: agent,
    before: terminalsOn,
    from: { x: 1000, y: 500 },
    ready: async (page) => {
      await agent(page).getByRole("button", { name: "Expand the agent" }).click();
      await agent(page).getByRole("textbox", { name: "Message the agent" }).waitFor();
    },
    play: async (page, hand) => {
      await hand.click(agent(page).getByRole("textbox", { name: "Message the agent" }));
      await hand.type("Draft SHOP-14 to In Progress");
      await wait(350);
      await page.keyboard.press("Enter");
      await agent(page).getByText("I drafted 1 change").waitFor();
      await wait(1500);
      await hand.type("Start Shell on SHOP-18");
      await wait(350);
      await page.keyboard.press("Enter");
      await agent(page).getByText("I proposed a terminal").waitFor();
      await wait(3400);
    },
  },
  terminal: {
    start: "/terminals",
    width: 1600,
    before: terminalsOn,
    from: { x: 760, y: 560 },
    ready: async (page) => {
      await page.goto(`${WEB}/views/list?focus=jira%3Ajira%2FSHOP-18`);
      await details(page).getByRole("link", { name: "Open a terminal" }).click();
      await page.getByRole("dialog", { name: "New terminal" }).waitFor();
    },
    play: async (page, hand) => {
      await wait(1300);
      await hand.click(page.getByRole("dialog", { name: "New terminal" }).getByRole("button", { name: "Start" }), { ms: 1000 });
      await terminal(page).getByText("/workspace #").first().waitFor();
      await wait(1100);
      await hand.click(terminal(page));
      await hand.type("cat /sluis/task.md");
      await page.keyboard.press("Enter");
      await wait(3000);
    },
  },
  commands: {
    start: "/views/board",
    width: 1600,
    play: async (page, hand) => {
      await wait(600);
      await page.keyboard.press("Meta+k");
      await wait(500);
      await hand.type("refund");
      await wait(900);
      // Past the filter and the question to the agent, to the first item found.
      for (let row = 0; row < 2; row++) {
        await page.keyboard.press("ArrowDown");
        await wait(250);
      }
      await wait(300);
      await page.keyboard.press("Enter");
      await wait(1700);
      await page.keyboard.press("Meta+k");
      await wait(400);
      await hand.type("planning");
      await wait(700);
      await page.keyboard.press("Enter");
      await wait(2300);
    },
  },
  // The guides' own (src/guides.tsx).
  connect: {
    start: "/",
    width: 1600,
    from: { x: 700, y: 330 },
    before: async (page) => {
      await without(page, "connections.", "mapping.");
      const gone = await page.request.delete(`${API}/api/secrets/azure-devops.read`);
      if (!gone.ok()) throw new Error(`Couldn't take the sample's token out: ${await gone.text()}`);
      await asOnRealTools(page);
    },
    play: async (page, hand) => {
      await wait(700);
      await hand.click(page.getByRole("main").getByRole("button", { name: /^Connect Azure DevOps/ }));
      await setting(page, "connections.azureDevOps.organization").waitFor();
      await wait(1000);
      await fillIn(page, hand, "connections.azureDevOps.organization", "example");
      await fillIn(page, hand, "connections.azureDevOps.projects", "Phoenix");
      const slot = setting(page, "connections.azureDevOps.readToken");
      await hand.click(slot.getByRole("button", { name: "Add azure-devops.read" }));
      await wait(500);
      await hand.type("not-a-real-token");
      await wait(400);
      await hand.click(slot.getByRole("button", { name: "Save in Secrets" }));
      await wait(2600);
    },
  },
  filter: {
    start: "/views/list",
    width: 1600,
    from: { x: 420, y: 420 },
    play: async (page, hand) => {
      await wait(500);
      await hand.click(page.getByRole("button", { name: "Filter", exact: true }));
      await wait(500);
      await hand.click(page.getByRole("option", { name: /^Kind/ }), { ms: 450 });
      await wait(500);
      await hand.click(page.getByRole("option", { name: "Bug", exact: true }), { ms: 500 });
      await wait(700);
      await page.keyboard.press("Escape");
      await wait(1300);
      await hand.click(page.getByRole("button", { name: "Query", exact: true }), { ms: 600 });
      await wait(700);
      await page.keyboard.press("Control+a");
      await hand.type("assignee = me and status != done");
      await wait(300);
      await page.keyboard.press("Enter");
      await wait(2400);
    },
  },
  create: {
    start: "/views/list",
    width: 1600,
    from: { x: 640, y: 560 },
    play: async (page, hand) => {
      await wait(500);
      await page.keyboard.press("Meta+k");
      await wait(400);
      await hand.type("new item");
      await wait(600);
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "New item" });
      await dialog.getByRole("textbox", { name: "Title" }).waitFor();
      await wait(800);
      await hand.type("Show stored cards at checkout");
      await page.keyboard.press("Enter"); // on to the description
      await wait(300);
      await hand.type("Pay again without typing the card's number.");
      await wait(500);
      await hand.click(dialog.getByRole("button", { name: "Save draft" }), { ms: 800 });
      await wait(1700);
      await hand.click(details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^(Apply|Create)/ }).first(), { ms: 900 });
      await wait(2600);
    },
  },
  model: {
    start: "/settings?section=ai&part=chat",
    width: 1600,
    from: { x: 760, y: 560 },
    before: (page) => without(page, "ai.chat."),
    play: async (page, hand) => {
      await wait(700);
      await fillIn(page, hand, "ai.chat.address", "http://127.0.0.1:18099/v1");
      await wait(900);
      await hand.click(page.getByRole("combobox", { name: "Chat model: name", exact: true }), { ms: 700 });
      await wait(500);
      await hand.click(page.getByRole("option").first(), { ms: 400 });
      await wait(2800);
    },
  },
  shortcut: {
    start: "/settings?section=shortcuts",
    width: 1600,
    from: { x: 720, y: 520 },
    play: async (page, hand) => {
      await wait(500);
      await hand.click(setting(page, "shortcuts.board").getByRole("button", { name: /^Board/ }).first(), { ms: 800 });
      await wait(1100);
      await page.keyboard.press("Meta+Shift+B");
      await wait(1700);
      await page.keyboard.press("Meta+Shift+B");
      await wait(2300);
    },
  },
};

async function record(browser, name, clip) {
  const context = await browser.newContext({ viewport: WINDOW, deviceScaleFactor: 2, colorScheme: "dark", reducedMotion: "no-preference", userAgent: MAC });
  const page = await context.newPage();
  await page.addInitScript(drawPointer);
  await page.addInitScript(slowDown, SLOWER);
  // The sample's dates are around February 2026, and the chart opens on today.
  await page.clock.setFixedTime(new Date("2026-02-10T09:00:00"));
  await page.request.post(`${API}/__test/reset`);
  await clip.before?.(page);
  await page.goto(WEB + clip.start);
  await page.locator("body").waitFor();
  await wait(1200);
  // The sample's token runs out in ten days, which the app says over every page.
  const notice = page.getByRole("button", { name: /^(Dismiss|Close|Hide)/ }).first();
  if (await notice.isVisible()) await notice.click();
  const hand = handOn(page);
  await hand.place(clip.from?.x ?? 700, clip.from?.y ?? 520);
  await clip.ready?.(page, hand);
  await wait(500);
  const only = clip.only ? await box(clip.only(page)) : undefined;

  const folder = mkdtempSync(path.join(tmpdir(), `sluis-clip-${name}-`));
  const frames = [];
  const session = await context.newCDPSession(page);
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(path.join(folder, file), Buffer.from(data, "base64"));
    frames.push({ file, at: metadata.timestamp });
    void session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await session.send("Animation.enable");
  await session.send("Animation.setPlaybackRate", { playbackRate: 1 / SLOWER });
  await session.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WINDOW.width * 2, maxHeight: WINDOW.height * 2 });
  try {
    await clip.play(page, hand);
  } catch (error) {
    await page.screenshot({ path: path.join(tmpdir(), `sluis-clip-${name}-failed.png`) });
    await context.close(); // no more frames for the folder that goes
    rmSync(folder, { recursive: true });
    throw error;
  }
  await session.send("Page.stopScreencast");
  const ended = Date.now() / 1000;
  await context.close();

  // Each frame stays until the next: a page that stands still sends none.
  const lines = frames.map((frame, i) => `file '${frame.file}'\nduration ${Math.max(0.001, ((frames[i + 1]?.at ?? ended) - frame.at) / SLOWER).toFixed(4)}`);
  writeFileSync(path.join(folder, "frames.txt"), `${lines.join("\n")}\nfile '${frames.at(-1).file}'\n`);
  const crop = only ? `crop=${only.width * 2}:${only.height * 2}:${only.x * 2}:${only.y * 2},` : "";
  const input = ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(folder, "frames.txt")];
  const filter = `${crop}scale=${clip.width}:-2:flags=lanczos:out_range=tv:out_color_matrix=bt709,fps=30,format=yuv420p`;
  const video = () => ffmpeg([...input, "-vf", filter, "-c:v", "libvpx-vp9", "-crf", "34", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "2", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-an", path.join(OUT, `${name}.webm`)]);
  // The still is the last frame: what the clip comes to, for who sees no motion.
  const still = () => ffmpeg(["-y", "-loglevel", "error", "-i", path.join(folder, frames.at(-1).file), "-vf", `${crop}scale=${clip.width}:-2:flags=lanczos`, "-c:v", "libwebp", "-quality", "82", "-frames:v", "1", path.join(OUT, `${name}.webp`)]);
  console.log(`${name}: ${frames.length} frames in ${((ended - frames[0].at) / SLOWER).toFixed(1)} s`);
  return () => Promise.all([video(), still()]).finally(() => rmSync(folder, { recursive: true }));
}

async function ffmpeg(args) {
  const run = spawn(FFMPEG, args, { stdio: ["ignore", "inherit", "inherit"] });
  const code = await new Promise((done, fail) => run.on("exit", done).on("error", (cause) => fail(new Error(`Couldn't start ffmpeg (${FFMPEG}). Install it, or name it in FFMPEG.`, { cause }))));
  if (code !== 0) throw new Error("ffmpeg couldn't make a clip. Its own words are above.");
}

const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !(name in CLIPS));
if (unknown.length > 0) throw new Error(`No clip is called ${unknown.join(", ")}. The clips are ${Object.keys(CLIPS).join(", ")}.`);
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  // The frames come in the browser's own scale, whatever the page's is.
  args: ["--force-device-scale-factor=2"],
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
});
// Recorded one at a time, as they share one api, and made into videos after, side by side: that takes the whole machine.
const make = [];
try {
  for (const [name, clip] of Object.entries(CLIPS)) if (wanted.length === 0 || wanted.includes(name)) make.push(await record(browser, name, clip));
} finally {
  await browser.close();
}
await Promise.all(make.map((one) => one()));
