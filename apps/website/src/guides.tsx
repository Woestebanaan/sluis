/**
 * The guides (PLAN.md section 15, "The product page"): how to do one thing in sluis at a time,
 * each with a recording of it in the app and a few steps. What's in bold is what the app calls it,
 * so a name that changes there changes here. Setting it up in full is README.md's, which these
 * link to.
 */
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Clip, type ClipName } from "./clip.tsx";
import { Ahead, Bar, BottomLinks, Key, REPOSITORY, WIDTH } from "./parts.tsx";

interface Guide {
  id: string;
  title: string;
  /** Its name in the list beside the guides. */
  short: string;
  about: string;
  clips: { name: ClipName; shows: string }[];
  steps: ReactNode[];
  /** What's good to know once it works. */
  note?: ReactNode;
}

const Keys = ({ children }: { children: string[] }) => (
  <span className="mx-0.5 inline-flex gap-1 align-middle">
    {children.map((key) => (
      <Key key={key}>{key}</Key>
    ))}
  </span>
);
const Code = ({ children }: { children: string }) => <code className="rounded bg-ink/7 px-1.5 py-0.5 text-[0.9em]">{children}</code>;
const Readme = ({ at, children }: { at: string; children: string }) => (
  <a href={`${REPOSITORY}#${at}`} className="font-semibold text-ink underline underline-offset-4">
    {children}
  </a>
);

const GROUPS: { name: string; guides: Guide[] }[] = [
  {
    name: "Start",
    guides: [
      {
        id: "connect",
        title: "Connect your first tool",
        short: "Connect a tool",
        about: "sluis shows nothing until it may read something. One tool is enough to begin with, and a token that only reads is all it needs.",
        clips: [{ name: "connect", shows: "On the start page Connect Azure DevOps adds a connection and opens its settings. An organization, a project and a read token are filled in, and the connection says Read-only." }],
        steps: [
          <>On the start page, choose the tool to connect. Later on, pick it at <b>New connection</b>, under <b>Settings</b>, <b>Connections</b>.</>,
          <>Fill in where your work is: the organization and projects for Azure DevOps, the address, email and projects for Jira, or the Project's address for GitHub.</>,
          <>Make a token that can only read. <b>How to get it</b>, at the token's row, has the steps for that tool.</>,
          <>Select <b>Add the token</b>, paste it, and select <b>Save in Secrets</b>. The first read starts by itself.</>,
        ],
        note: (
          <>
            Tokens are kept encrypted and never shown again. To change items from sluis, add a second token, the <b>write token</b>, in the same place. Two Jiras, or two organizations? Add a connection for each, and give it a name of its own at <b>shown as</b>. The full setup is in the <Readme at="getting-started">README</Readme>.
          </>
        ),
      },
      {
        id: "find",
        title: "Find anything from the keyboard",
        short: "Find anything",
        about: "One box finds items, opens pages and starts most of what sluis can do.",
        clips: [{ name: "commands", shows: "The command menu finds an item by a word of its title and opens it, then opens the planning chart." }],
        steps: [
          <>Press <Keys>{["⌘", "K"]}</Keys>, or <Keys>{["Ctrl", "K"]}</Keys> on Windows and Linux.</>,
          <>Type an item's number, a word of its title, or a page's name.</>,
          <>Go down with the arrow keys and press Enter. An item opens beside the page you're on.</>,
        ],
        note: <>The pages have keys of their own too, <Keys>{["⌘", "1"]}</Keys> for the graph and so on. The start page lists them.</>,
      },
    ],
  },
  {
    name: "Look",
    guides: [
      {
        id: "graph",
        title: "See how the work hangs together",
        short: "Read the graph",
        about: "The graph has every item under its parent, and draws the links between them, also from one tool to another.",
        clips: [{ name: "graph", shows: "The graph slides from Jira's items over to Azure DevOps's, with links between them, and a story opens beside it." }],
        steps: [
          <>Open <b>Graph</b> and drag the canvas to move along it.</>,
          <>Open or close what's under a card with the round button on its right edge. <b>Expand one level</b> and <b>Collapse one level</b>, at the top, do it for all of them.</>,
          <>Select a card to see its details beside the graph.</>,
          <>Follow the dotted lines: they're what blocks, or relates to, what.</>,
        ],
      },
      {
        id: "filter",
        title: "Narrow it down",
        short: "Filter and query",
        about: "Click a filter together, or type it. They're the same filter, so you can start with one and finish with the other.",
        clips: [{ name: "filter", shows: "The list is filtered to bugs from the Filter menu. Then Query opens, and assignee = me and status != done leaves the open items of one person." }],
        steps: [
          <>Press <Keys>{["F"]}</Keys> or select <b>Filter</b>, and tick what you want to see. Each field that's filtering becomes a chip.</>,
          <>Want something the menu can't say? Select <b>Query</b>, which shows your filter as a line of text.</>,
          <>Change the line and press Enter. The <b>?</b> at its end lists what you can write, and a mistake is explained in place.</>,
        ],
        note: (
          <>
            Some to copy:
            {["assignee = me and status != done", "kind = bug and blocked = yes", "kind = story and (tag = ux or sprint is not empty)"].map((query) => (
              <span key={query} className="mt-1 block">
                <Code>{query}</Code>
              </span>
            ))}
            <span className="mt-3 block">With more than one connection to a tool, the filter has <b>Connection</b> too.</span>
          </>
        ),
      },
      {
        id: "plan",
        title: "Plan with dates",
        short: "Plan with dates",
        about: "Planning puts every item with dates on one chart, next to what it waits for.",
        clips: [{ name: "plan", shows: "A story is dragged three weeks later on the planning chart, past the story it blocks, and applied from the message." }],
        steps: [
          <>Open <b>Planning</b>. Drag a bar to move an item, or one of its ends to change one date.</>,
          <>Watch the arrows: one turns red when an item starts before what it waits for is finished.</>,
          <>Select <b>Apply</b> in the message to send the new dates to the tool, or leave them as a draft for now.</>,
        ],
        note: <>An item without dates gets them in its details. <b>Critical path</b>, under <b>Options</b>, shows the chain that has no room left.</>,
      },
    ],
  },
  {
    name: "Change",
    guides: [
      {
        id: "change",
        title: "Change an item",
        short: "Change an item",
        about: "What you change in an item's details is a draft first. Your tools hear about it when you say so.",
        clips: [{ name: "draft", shows: "In an item's details the status and the priority are changed. Both wait as drafts, until a click on Apply changes them in Jira." }],
        steps: [
          <>Open an item and select the field to change, such as <b>Status</b>.</>,
          <>Change as many as you like. Each waits as a draft, marked in every view.</>,
          <>Select <b>Apply</b> to send them, or <b>Discard</b> to forget them.</>,
        ],
        note: <>If someone changed the same item meanwhile, sluis says so before it writes. Changed your mind afterwards? Each change under <b>Activity</b> has a <b>Revert</b>.</>,
      },
      {
        id: "create",
        title: "Make a new item",
        short: "Make an item",
        about: "Write it down now and decide on the rest later. Nothing exists in your tools until you apply it.",
        clips: [{ name: "create", shows: "New item is opened from the command menu. A title and a description are typed and saved as a draft, and Apply creates it." }],
        steps: [
          <>Press <Keys>{["⌘", "K"]}</Keys>, type “new item” and press Enter.</>,
          <>Give it a title and a description. It needs both.</>,
          <>Select <b>Save draft</b>. Its details open, where you fill in the rest and can change its type.</>,
          <>Select <b>Apply</b> to create it in the tool.</>,
        ],
        note: <>To put it under a parent right away, use <b>Add a child</b> in the parent's details. A new GitHub issue always needs one: that says which repository it goes into.</>,
      },
      {
        id: "board",
        title: "Move cards on the board",
        short: "Use the board",
        about: "Your boards from every tool, as one. This is the quick way: a card you drop is changed in its tool at once.",
        clips: [{ name: "board", shows: "A Jira bug is dragged from To do to In progress, and a message says it changed in Jira." }],
        steps: [
          <>Switch on the boards you want from Jira and Azure DevOps under <b>Settings</b>, <b>Mapping</b>. A GitHub Project's board is there by itself.</>,
          <>Open <b>Board</b> and drag a card to another column. Its status changes in the tool it came from.</>,
          <>Drag it up or down within a column to change its place there.</>,
        ],
        note: <>On GitHub a card can go to another column, but its place within one can't be changed from sluis yet.</>,
      },
      {
        id: "duplicates",
        title: "Clear up duplicates",
        short: "Clear up duplicates",
        about: "The same work, written down twice? sluis finds the likely ones, within a tool and between them, and you decide.",
        clips: [{ name: "duplicates", shows: "A Jira story's links show an Azure DevOps story as a duplicate, with the reason, and a click on Same work links the two." }],
        steps: [
          <>Switch on <b>Duplicate detection</b> under <b>Settings</b>, <b>AI</b>. It works without a model too, and compares words then.</>,
          <>Open an item, go to <b>Links</b>, and select <b>Scan for duplicates</b>.</>,
          <>Select <b>Same work</b> to link the two, or <b>Not the same</b> to keep them apart.</>,
        ],
      },
    ],
  },
  {
    name: "Get help from a model",
    guides: [
      {
        id: "agent",
        title: "Switch on the agent",
        short: "Switch on the agent",
        about: "Bring your own model. Any server that speaks OpenAI's API will do, one on your own computer too. Until you name one, there's no AI in the app.",
        clips: [
          { name: "model", shows: "In the settings a chat model's address is typed and its name picked from the server's list. AI is on, and the agent appears at the right." },
          { name: "agent", shows: "Asked to, the agent drafts a change of status, then proposes a terminal for a bug on a card that waits for Start." },
        ],
        steps: [
          <>Open <b>Settings</b>, <b>AI</b>, and fill in the <b>address</b> of the chat model's server, such as <Code>http://localhost:8080/v1</Code>.</>,
          <>If it asks for a key, select <b>Add the key</b>.</>,
          <>Pick the model's <b>name</b> from the list. That's the switch: the agent is now on the right of every page.</>,
          <>Ask it something, or have it write a change: “Draft SHOP-14 to In Progress”.</>,
        ],
        note: <>The agent can only draft. You apply what it wrote, or throw it away, the same as your own drafts.</>,
      },
      {
        id: "terminal",
        title: "Start a terminal on a task",
        short: "Start a terminal",
        about: "A shell or a coding agent in a container, with the work item's text already in it. You need a Kubernetes cluster for this; one on your own computer is fine.",
        clips: [{ name: "terminal", shows: "New terminal shows what goes in for a Jira bug. After Start, the shell opens and prints the task's file." }],
        steps: [
          <>Under <b>Settings</b>, <b>Terminals</b>, find your cluster and follow <b>Make it ready</b>, which gives you two commands to run once. Then switch on the new entry whose name starts with <Code>sluis-</Code>.</>,
          <>Select <b>Add a pod</b> and pick what a terminal starts with: Shell, Claude Code or Qwen Code.</>,
          <>Open a work item and select <b>Open a terminal</b>. Look over what goes in, then select <b>Start</b>.</>,
          <>The task is in <Code>/sluis/task.md</Code>. When you're done, <b>Stop</b> ends the program and <b>Remove</b> takes the container away.</>,
        ],
        note: (
          <>
            Your folders go in as copies, and only the ones you choose. Setting up a first cluster is in the <Readme at="19-terminals-a-first-cluster-a-pod-and-a-terminal">README</Readme>.
          </>
        ),
      },
    ],
  },
  {
    name: "Make it yours",
    guides: [
      {
        id: "shortcuts",
        title: "Change the shortcuts",
        short: "Change shortcuts",
        about: "Every page has keys, and so have search, the filter, going back and more. All of them can be others.",
        clips: [{ name: "shortcut", shows: "In the settings the board's shortcut is changed to Command, Shift and B, and pressing those opens the board." }],
        steps: [
          <>Open <b>Settings</b>, <b>Keyboard shortcuts</b>, and select the keys you want to change. The pages come first, the rest is below them.</>,
          <>Press the new ones. They're saved at once, and sluis says so when they're taken.</>,
          <>Backspace takes the shortcut away, and Escape leaves it as it was.</>,
        ],
      },
    ],
  },
];

function Article({ guide }: { guide: Guide }) {
  return (
    <article id={guide.id} aria-labelledby={`${guide.id}-title`} className="border-t border-line py-14 first:border-t-0 first:pt-0">
      <h3 id={`${guide.id}-title`} className="text-[clamp(1.6rem,3vw,2.1rem)] leading-tight font-bold tracking-tight">
        {guide.title}
      </h3>
      <p className="mt-3 max-w-[62ch] text-[17px] leading-relaxed text-soft">{guide.about}</p>
      {guide.clips.map(({ name, shows }) => (
        // The agent's is a sidebar: tall, so it isn't as wide as the page.
        <Clip key={name} name={name} shows={shows} className={`mt-7 ${name === "agent" || name === "duplicates" ? "max-w-[25rem]" : ""}`} />
      ))}
      <ol className="mt-8 max-w-[66ch] list-decimal space-y-3 pl-6 leading-relaxed marker:font-bold marker:text-red dark:marker:text-ink">
        {guide.steps.map((step, index) => (
          <li key={index} className="pl-2">
            {step}
          </li>
        ))}
      </ol>
      {guide.note && <p className="mt-6 max-w-[66ch] rounded-xl bg-field px-5 py-4 leading-relaxed">{guide.note}</p>}
    </article>
  );
}

const Contents = () => (
  <>
    {GROUPS.map(({ name, guides }) => (
      <div key={name} className="mb-6">
        <p className="text-sm font-semibold text-soft">{name}</p>
        <ul className="mt-1">
          {guides.map(({ id, short }) => (
            <li key={id}>
              <a href={`#${id}`} className="block py-1.5 underline-offset-4 hover:underline max-lg:py-2.5">
                {short}
              </a>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </>
);

export function Guides() {
  return (
    <div id="top">
      <header className="bg-red px-[max(5vw,1rem)] text-cream">
        <Bar home="index.html" />
        <div className={`${WIDTH} pt-10 pb-16`}>
          <h1 className="text-[clamp(2.4rem,5.4vw,4rem)]">Guides</h1>
          <p className="mt-4 max-w-[52ch] text-lg leading-relaxed">One thing at a time: a short recording of it in the app, and the steps to do it yourself.</p>
          <Ahead className="mt-8" />
        </div>
      </header>
      <div className="bg-page px-[max(5vw,1rem)] py-14">
        <div className={`${WIDTH} grid gap-x-16 lg:grid-cols-[13rem_minmax(0,1fr)]`}>
          <nav aria-label="Guides" className="max-lg:mb-12">
            <div className="sticky top-8 hidden max-h-[calc(100vh-4rem)] overflow-y-auto lg:block">
              <Contents />
            </div>
            <details className="rounded-xl bg-field px-5 lg:hidden">
              <summary className="cursor-pointer py-4 font-semibold">All guides</summary>
              <div className="grid gap-x-8 pb-2 sm:grid-cols-2">
                <Contents />
              </div>
            </details>
          </nav>
          <main className="min-w-0 max-w-[56rem]">
            {GROUPS.map(({ name, guides }) => (
              <section key={name} aria-label={name} className="border-line not-first:border-t not-first:pt-14">
                {guides.map((guide) => (
                  <Article key={guide.id} guide={guide} />
                ))}
              </section>
            ))}
          </main>
        </div>
      </div>
      <footer className="bg-red px-[max(5vw,1rem)] pt-14 pb-10 text-cream">
        <div className={WIDTH}>
          <h2 className="text-[clamp(1.6rem,3vw,2.1rem)]">Something missing, or plain wrong?</h2>
          <p className="mt-3 max-w-[56ch]">sluis is open source, these guides included. Say what tripped you up.</p>
          <a href={`${REPOSITORY}/issues/new`} className="mt-6 mb-12 inline-flex h-11 items-center gap-2 rounded-full bg-cream px-5 font-semibold text-deep hover:bg-white">
            Open an issue <ArrowUpRight className="size-4" aria-hidden />
          </a>
          <BottomLinks />
        </div>
      </footer>
    </div>
  );
}
