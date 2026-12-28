/**
 * The product page (PLAN.md section 15, "The product page"): what sluis is, shown with recordings
 * of the app itself, and where to get it. On GitHub Pages (repositories.yml). What it says has to be
 * true of the version it's published with: README.md in this folder lists what to look at.
 */
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { Clip } from "./clip.tsx";
import { Island } from "./island.tsx";
import { AHEAD, Ahead, Bar, BottomLinks, Key, REPOSITORY, WIDTH } from "./parts.tsx";
import { Views } from "./views.tsx";

const RELEASE = `${REPOSITORY}/releases/latest`;

const BAND = "px-[max(5vw,1rem)] py-[clamp(4rem,9vw,8rem)]";
const TITLE = "text-[clamp(2rem,4.4vw,3.25rem)]";
const LEAD = "mt-5 max-w-[60ch] text-[17px] leading-relaxed";

function Top() {
  return (
    <header className="relative overflow-hidden bg-red text-cream">
      {/* The island is drawn in the middle of its canvas: a canvas wider than the page puts it on the right. */}
      <Island className="absolute top-0 left-0 h-full w-[162%] lg:w-[152%] max-sm:-left-[3%] max-sm:h-[46%] max-sm:w-[106%]" />
      {/* On a phone the island stands over the words: its sea ends before them. */}
      <div className="absolute inset-x-0 top-[32%] h-[14.5%] bg-linear-to-t from-red to-transparent sm:hidden" />
      <div className="relative px-[max(5vw,1rem)]">
        <Bar home="" />
        <div className={`${WIDTH} pt-[clamp(15rem,58vw,18rem)] pb-14 sm:pt-[clamp(4rem,10vh,8rem)] sm:pb-20`}>
          <h1 className="max-w-[13ch] text-[clamp(2.6rem,6.2vw,4.75rem)] sm:max-w-[11ch]">All your work items on one map</h1>
          <p className="mt-6 max-w-[42ch] text-lg leading-relaxed sm:max-lg:max-w-[30ch]">sluis is a desktop app that puts Jira, Azure DevOps and GitHub side by side, and shows how their work hangs together.</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 sm:max-lg:flex-col sm:max-lg:items-start">
            <a href="#download" className="inline-flex h-12 items-center gap-2 rounded-full bg-cream px-6 font-semibold text-deep hover:bg-white">
              Get sluis <ArrowDown className="size-4" aria-hidden />
            </a>
            <span className="text-[15px]">
              Free, and{" "}
              <a href="#source" className="underline decoration-cream/50 underline-offset-4 hover:decoration-cream">
                open source
              </a>
              , down to this island
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}

const STEPS = [
  ["You or the agent write a draft", "A changed field, a new item, another parent. It's kept in sluis, and your tools know nothing of it."],
  ["It waits where the item is", "Marked in every view, with what it was and what it becomes. Change it, or throw it away."],
  ["You click Apply", "sluis looks first whether someone changed the item meanwhile, then writes to the tool and reads it back."],
] as const;

const KEPT = [
  ["It runs on your computer", "One app with its own database in a folder. There's no server of ours and no account to make."],
  ["Reading and writing have separate tokens", "Give it only the one that reads, and it can change nothing. Both are encrypted, with keys kept outside the database."],
  ["AI is off until you choose a model", "Any server that speaks OpenAI's API, one on your own machine too. Without a model there's no trace of AI in the app."],
] as const;

const OPEN = [
  { does: "Read it", why: "The code, the plan and a log of why things are the way they are.", action: "Browse the source", href: REPOSITORY },
  { does: "Grumble about it", why: "Something broken, missing or just odd? Say so, no form to fill in.", action: "Open an issue", href: `${REPOSITORY}/issues/new` },
  { does: "Run off with it", why: "Fork it, bend it to your own work, use it at your job. Apache 2.0 is fine with all of that.", action: "Read the licence", href: `${REPOSITORY}/blob/main/LICENSE` },
] as const;

/** README.md's first run (step 2), which reads the recorded sample data. */
const FIRST_RUN = [`git clone ${REPOSITORY}`, "cd sluis", "pnpm install", "cp .env.example .env", "pnpm dev"];

const SYSTEMS = [
  { name: "Windows", what: "An installer for 64-bit Windows 10 and 11. It isn't signed yet, so Windows asks before it runs.", action: "Get the installer", href: RELEASE },
  { name: "Linux", what: "A .deb, an .rpm and an AppImage, for 64-bit Intel and AMD, on Ubuntu 24.04, Debian 13, Fedora 40 or newer.", action: "Get the package", href: RELEASE },
  AHEAD
    ? { name: "macOS", what: "A disk image, for a Mac with Apple's own chip, signed and checked by Apple. It comes with the next release.", action: "See the releases", href: `${REPOSITORY}/releases` }
    : { name: "macOS", what: "A disk image, for a Mac with Apple's own chip. It's signed, and checked by Apple.", action: "Get the disk image", href: RELEASE },
] as const;

export function ProductPage() {
  return (
    <div id="top">
      <Top />
      <main>
        <section id="views" className={`${BAND} bg-page`}>
          <div className={WIDTH}>
            <h2 className={`${TITLE} mb-8 max-w-[20ch]`}>The same work, four ways to look at it</h2>
            <Views />
            <p className="mt-8 text-soft">
              How each of them works is in the{" "}
              <a href="guides.html" className="font-semibold text-ink underline underline-offset-4">
                guides
              </a>
              , a short recording and a few steps at a time.
            </p>
          </div>
        </section>

        <section className={`${BAND} bg-field`}>
          <div className={`${WIDTH} grid items-center gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]`}>
            <div>
              <h2 className={TITLE}>Nothing goes out until you open the gate</h2>
              <p className={`${LEAD} text-soft`}>A sluis is a lock in a canal. This one stands between your ideas and your tools.</p>
              <ol className="mt-8">
                {STEPS.map(([title, text]) => (
                  <li key={title} className="relative border-l-[3px] border-red pb-6 pl-6 last:border-transparent last:pb-0">
                    <span className="absolute top-1 -left-[9px] size-[15px] rounded-full bg-red" />
                    <h3 className="font-semibold">{title}</h3>
                    <p className="mt-1 text-soft">{text}</p>
                  </li>
                ))}
              </ol>
            </div>
            <Clip name="draft" shows="In an item's details the status and the priority are changed. Both wait as drafts, until a click on Apply changes them in Jira." />
          </div>
        </section>

        <section id="agent" className={`${BAND} bg-page`}>
          <div className={`${WIDTH} grid gap-x-[clamp(2rem,7vw,7rem)] gap-y-20 md:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]`}>
            <div className="flex flex-col">
              <h2 className={TITLE}>Finds what's written down twice</h2>
              <p className={`${LEAD} mb-10 text-soft`}>
                The same work often stands in two tools, or in two Jiras, under two names. sluis compares the words, and with a model the meaning too, and says why it thinks two items are one. You decide.
              </p>
              <Clip name="duplicates" className="mt-auto" shows="A Jira story's links show an Azure DevOps story as a duplicate, with the reason, and a click on Same work links the two." />
            </div>
            <div className="flex flex-col">
              <h2 className={TITLE}>An agent that drafts and never applies</h2>
              <p className={`${LEAD} mb-10 text-soft`}>
                Ask about your work, or have it write the change. It searches your items and answers with links to them. It has no button to apply with, so what it proposes waits for you.
              </p>
              <Clip name="agent" className="mt-auto" shows="Asked to, the agent drafts a change of status, then proposes a terminal for a bug on a card that waits for Start." />
            </div>
          </div>
        </section>

        <section className={`${BAND} bg-night text-cream`}>
          <div className={WIDTH}>
            <div className="mb-10 grid gap-x-14 lg:grid-cols-2 lg:items-end">
              <h2 className={TITLE}>From a work item to a terminal that knows the task</h2>
              <p className={`${LEAD} text-cream/75`}>
                Start a coding agent or a plain shell in a container on your own Kubernetes cluster. The task goes in as a file, with copies of the folders you choose. The rest of your computer stays out of it.
              </p>
            </div>
            <Clip name="terminal" shows="New terminal shows what goes in for a Jira bug. After Start, the shell opens and prints the task's file." />
          </div>
        </section>

        <section className={`${BAND} bg-field`}>
          <div className={`${WIDTH} grid items-center gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]`}>
            <Clip name="commands" className="max-lg:order-last" shows="The command menu finds an item by a word of its title and opens it, then opens the planning chart." />
            <div>
              <h2 className={TITLE}>Everything is a few keys away</h2>
              <p className={`${LEAD} text-soft`}>One box finds an item by its number or a word of its title, opens any page, and hands a question to the agent.</p>
              <dl className="mt-8 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-3">
                <dt className="flex gap-1">
                  <Key>⌘</Key>
                  <Key>K</Key>
                </dt>
                <dd>Search or run a command</dd>
                <dt className="flex items-center gap-1">
                  <Key>⌘</Key>
                  <Key>1</Key> to <Key>7</Key>
                </dt>
                <dd>Go to a page</dd>
              </dl>
              <p className="mt-4 text-sm text-soft">On Windows and Linux it's Ctrl. Every shortcut can be changed.</p>
            </div>
          </div>
        </section>

        <section className={`${BAND} bg-page`}>
          <div className={WIDTH}>
            <h2 className={`${TITLE} max-w-[18ch]`}>Your work stays yours</h2>
            <dl className="mt-10 grid gap-x-14 lg:grid-cols-3">
              {KEPT.map(([title, text]) => (
                <div key={title} className="border-t border-line py-7">
                  <dt className="text-xl font-semibold tracking-tight">{title}</dt>
                  <dd className="mt-2 max-w-[52ch] text-soft">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="source" className={`${BAND} bg-field`}>
          <div className={`${WIDTH} grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-12 lg:grid-cols-2`}>
            <div>
              <h2 className={TITLE}>It's open source. Help yourself.</h2>
              <p className={`${LEAD} text-soft`}>
                sluis began as one person's own planner, and it still is one. It turned out handy enough to leave the gate open, so the whole thing is on GitHub. No paid version, no “contact sales”.
              </p>
              <div className="mt-10">
                <h3 className="font-semibold">Have a poke around first</h3>
                <p className="mt-1 max-w-[60ch] text-soft">It starts on made-up work items, so you need no token and can't break anything. You do need Node 22.13 or newer, and pnpm. Then open localhost:5173.</p>
                <pre className="mt-4 overflow-x-auto rounded-xl bg-night p-5 text-sm leading-7 text-cream" tabIndex={0} aria-label="Commands to run sluis from its source">
                  <code>{FIRST_RUN.join("\n")}</code>
                </pre>
              </div>
            </div>
            <ul className="lg:mt-2">
              {OPEN.map(({ does, why, action, href }) => (
                <li key={does} className="border-t border-line py-7 last:border-b">
                  <h3 className="text-2xl font-bold tracking-tight">{does}</h3>
                  <p className="mt-2 max-w-[52ch] text-soft">{why}</p>
                  <a href={href} className="mt-2 inline-flex items-center gap-1.5 py-2 font-semibold text-red underline-offset-4 hover:underline dark:text-ink">
                    {action} <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer id="download" className="bg-red px-[max(5vw,1rem)] pt-[clamp(4rem,9vw,8rem)] pb-10 text-cream">
        <div className={WIDTH}>
          <h2 className={TITLE}>Get sluis</h2>
          <p className={LEAD}>Connect one tool with a token that can read, and the map draws itself. Add the others later, or a second Jira. GitHub is the newest of the three: not every change to an issue works from sluis yet, and it tells you when one doesn't.</p>
          <Ahead className="mt-8" />
          <ul className="mt-10">
            {SYSTEMS.map(({ name, what, action, href }) => (
              <li key={name} className="grid gap-x-10 gap-y-3 border-t border-cream/35 py-6 md:grid-cols-[10rem_minmax(0,1fr)_auto] md:items-center">
                <h3 className="text-2xl font-bold tracking-tight">{name}</h3>
                <p className="max-w-[60ch]">{what}</p>
                <a href={href} className="inline-flex h-11 items-center gap-2 justify-self-start rounded-full bg-cream px-5 font-semibold text-deep hover:bg-white">
                  {action} <ArrowUpRight className="size-4" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-10">
            <BottomLinks />
          </div>
        </div>
      </footer>
    </div>
  );
}
