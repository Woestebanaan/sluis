/**
 * "Get sluis", the foot of the product page (PLAN.md section 15, "The product page"), on one screen
 * of a computer: a tab for each system, the visitor's own first, with what it needs, how to install
 * it, how it's updated and where its data is; under them what to do at the first start. README.md's
 * steps 15 and 17 and docs/runbook.md have the same facts: one that changes there changes here.
 */
import { ArrowUpRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { BottomLinks, REPOSITORY, WIDTH } from "./parts.tsx";
import { Tabs } from "./tabs.tsx";

const RELEASE = `${REPOSITORY}/releases/latest`;

const Code = ({ children }: { children: string }) => <code className="rounded bg-night/30 px-1.5 py-0.5 text-[0.9em] [overflow-wrap:anywhere]">{children}</code>;

const Steps = ({ children }: { children: ReactNode[] }) => (
  <ol className="list-decimal space-y-2 pl-5 marker:font-bold">
    {children.map((step, index) => (
      <li key={index} className="pl-1.5">
        {step}
      </li>
    ))}
  </ol>
);

/** One of Linux's three ways: what to do, and beside it the commands. */
const Way = ({ name, commands, children }: { name: string; commands: string[]; children: ReactNode }) => (
  <div className="grid gap-x-10 gap-y-2 not-first:mt-4 lg:not-first:mt-3 lg:grid-cols-[minmax(0,1fr)_33.5rem] lg:items-center">
    <div>
      <h4 className="font-semibold">{name}</h4>
      <p>{children}</p>
    </div>
    <pre className="overflow-x-auto rounded-xl bg-night px-4 py-2.5 text-sm leading-5 text-cream" tabIndex={0} aria-label={`Commands for ${name}`}>
      <code>{commands.join("\n")}</code>
    </pre>
  </div>
);

const ITSELF = (
  <>
    sluis looks for a new version, downloads it, and then shows <b>Restart to update</b>. When it looks is a setting, under <b>Settings</b>, <b>About</b>.
  </>
);

interface System {
  label: string;
  /** What the browser says of a computer with it (navigator.userAgent). */
  known: RegExp;
  needs: string;
  action: string;
  install: ReactNode;
  updates: ReactNode;
  data: string;
}

const SYSTEMS: System[] = [
  {
    label: "Windows",
    known: /Windows/,
    needs: "For 64-bit Windows 10 or 11.",
    action: "Get the installer",
    install: (
      <Steps>
        {[
          <>
            On the release's page, under <b>Assets</b>, download the file that ends in <Code>_x64-setup.exe</Code> and open it.
          </>,
          <>
            Windows warns you first, because the installer isn't signed yet. Select <b>More info</b>, then <b>Run anyway</b>.
          </>,
          <>It installs for your own account, without asking for an administrator. On Windows 10 it also fetches WebView2, which draws the window, if that isn't there yet.</>,
        ]}
      </Steps>
    ),
    updates: ITSELF,
    data: "%APPDATA%\\cloud.smeding.sluis",
  },
  {
    label: "macOS",
    known: /Mac OS X/,
    needs: "For macOS 13.5 or newer, on a Mac with Apple's own chip (M1 or later). There's no version for Intel Macs.",
    action: "Get the disk image",
    install: (
      <Steps>
        {[
          <>
            On the release's page, under <b>Assets</b>, download the file that ends in <Code>_aarch64.dmg</Code> and open it.
          </>,
          <>
            Drag sluis onto <b>Applications</b>, then eject the disk image.
          </>,
          <>
            Open sluis from Applications. The first time, macOS asks whether you want to open an app from the internet: select <b>Open</b>.
          </>,
        ]}
      </Steps>
    ),
    updates: ITSELF,
    data: "~/Library/Application Support/cloud.smeding.sluis",
  },
  {
    label: "Linux",
    known: /Linux|X11/,
    needs: "For 64-bit Intel or AMD, with glibc 2.39 or newer: Ubuntu 24.04, Debian 13, Fedora 40 and later.",
    action: "Get the package",
    install: (
      <>
        <Way name="Debian, Ubuntu and Mint" commands={["sudo apt install ./sluis_*_amd64.deb"]}>
          Download the <Code>.deb</Code> and install it from the folder it's in. It asks whether to add sluis's apt repository, which brings the new versions.
        </Way>
        <Way name="Fedora" commands={["sudo curl -fsSL -o /etc/yum.repos.d/sluis.repo \\", "  https://smeding-cloud.github.io/sluis/rpm/sluis.repo", "sudo dnf install sluis"]}>
          Add sluis's dnf repository and install from it, with nothing to download first. dnf shows sluis's key and asks once whether to trust it.
        </Way>
        <Way name="Anything else" commands={["chmod +x sluis_*_amd64.AppImage", "./sluis_*_amd64.AppImage"]}>
          Download the <Code>.AppImage</Code>, one file that you open without installing it. If it says FUSE is missing, install <Code>fuse3</Code>.
        </Way>
      </>
    ),
    updates: (
      <>
        With <Code>sudo apt upgrade</Code> or <Code>sudo dnf upgrade</Code>: sluis only says that there's a new version. The AppImage updates itself, if it's in a folder you can write to.
      </>
    ),
    data: "~/.local/share/cloud.smeding.sluis",
  },
];

const FIRST_START: ReactNode[] = [
  <>
    Select <b>Connect Jira</b>, <b>Connect Azure DevOps</b> or <b>Connect GitHub</b> on the start page.
  </>,
  <>
    Fill in where your work is, and add a token that can read it. <b>How to get it</b>, beside the token, has the steps.
  </>,
  <>The first read starts by itself. Items show up as they come in, which can take a while for a big project.</>,
  <>
    To change items from sluis, add a <b>write token</b> later, in the same place. Without one, sluis only reads.
  </>,
];

export function GetSluis() {
  const [chosen, setChosen] = useState(() => Math.max(0, SYSTEMS.findIndex(({ known }) => known.test(navigator.userAgent))));
  const { needs, action, install, updates, data } = SYSTEMS[chosen]!;
  return (
    // The negative margin undoes the page's scroll padding: a link here shows the whole of it, from its top edge.
    <footer id="download" className="flex -scroll-mt-6 flex-col bg-red px-[max(5vw,1rem)] pt-[clamp(1.5rem,4vh,4rem)] pb-2 text-[15px] leading-normal text-cream lg:min-h-svh">
      <div className={`${WIDTH} flex grow flex-col`}>
        <div className="grid gap-x-10 gap-y-5 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
          <h2 className="text-[clamp(2rem,4vw,3rem)]">Get sluis</h2>
          <Tabs id="system" label="Your system" tabs={SYSTEMS} chosen={chosen} onChoose={setChosen} on="red" />
        </div>

        <div role="tabpanel" id="system" aria-labelledby={`system-${chosen}`} className="mt-4 border-t border-cream/35 pt-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-10 gap-y-3">
            <p className="max-w-[90ch] text-base">{needs}</p>
            <a href={RELEASE} className="inline-flex h-11 items-center gap-2 rounded-full bg-cream px-5 font-semibold text-deep hover:bg-white">
              {action} <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </div>
          {install}
          <dl className="mt-4 grid gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,1fr)_33.5rem]">
            <div>
              <dt className="font-semibold">Updates</dt>
              <dd>{updates}</dd>
            </div>
            <div>
              <dt className="font-semibold">Your data</dt>
              <dd>
                <Code>{data}</Code>
              </dd>
            </div>
          </dl>
        </div>

        <div className="mt-4 mb-5 border-t border-cream/35 pt-4">
          <h3 className="flex flex-wrap items-baseline gap-x-5 text-lg font-bold tracking-tight">
            The first start
            <a href="guides.html#connect" className="text-[15px] font-medium tracking-normal underline decoration-cream/50 underline-offset-4 hover:decoration-cream">
              See it done in the guide
            </a>
            <span className="text-[15px] font-normal tracking-normal lg:ml-auto">On GitHub, sluis can't apply every change yet, and tells you which.</span>
          </h3>
          <ol className="mt-2 grid list-decimal gap-x-10 gap-y-2 pl-5 marker:font-bold sm:grid-cols-2 lg:grid-cols-4">
            {FIRST_START.map((step, index) => (
              <li key={index} className="pl-1">
                {step}
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-auto">
          <BottomLinks />
        </div>
      </div>
    </footer>
  );
}
