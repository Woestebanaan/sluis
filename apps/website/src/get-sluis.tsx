/**
 * "Get sluis", the foot of the product page (PLAN.md section 15, "The product page"): for each
 * system what it needs, which file to take, how to install it, how it's updated and where it keeps
 * its data, then what to do at the first start. README.md's steps 15 and 17 and docs/runbook.md
 * have the same facts: one that changes there changes here.
 */
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { BottomLinks, REPOSITORY, WIDTH } from "./parts.tsx";

const RELEASE = `${REPOSITORY}/releases/latest`;

const Code = ({ children }: { children: string }) => <code className="rounded bg-night/30 px-1.5 py-0.5 text-[0.9em] [overflow-wrap:anywhere]">{children}</code>;

function Commands({ label, children }: { label: string; children: string[] }) {
  return (
    <pre className="mt-3 overflow-x-auto rounded-xl bg-night p-4 text-sm leading-7 text-cream" tabIndex={0} aria-label={label}>
      <code>{children.join("\n")}</code>
    </pre>
  );
}

const Steps = ({ children }: { children: ReactNode[] }) => (
  <ol className="list-decimal space-y-2 pl-5 marker:font-bold">
    {children.map((step, index) => (
      <li key={index} className="pl-1.5">
        {step}
      </li>
    ))}
  </ol>
);

const Way = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="not-first:mt-8">
    <h4 className="mb-1.5 font-semibold">{name}</h4>
    {children}
  </div>
);

const ITSELF = (
  <>
    sluis looks for a new version, downloads it, and then shows <b>Restart to update</b>. When it looks is a setting, under <b>Settings</b>, <b>About</b>.
  </>
);

interface System {
  name: string;
  needs: string;
  action: string;
  install: ReactNode;
  updates: ReactNode;
  data: string;
}

const SYSTEMS: System[] = [
  {
    name: "Windows",
    needs: "64-bit Windows 10 or 11",
    action: "Get the installer",
    install: (
      <Steps>
        {[
          <>
            Download the file that ends in <Code>_x64-setup.exe</Code> and open it.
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
    name: "macOS",
    needs: "macOS 13.5 or newer, on a Mac with Apple's own chip (M1 or later). There's no version for Intel Macs.",
    action: "Get the disk image",
    install: (
      <Steps>
        {[
          <>
            Download the file that ends in <Code>_aarch64.dmg</Code> and open it.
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
    name: "Linux",
    needs: "64-bit Intel or AMD, with glibc 2.39 or newer: Ubuntu 24.04, Debian 13, Fedora 40 and later",
    action: "Get the package",
    install: (
      <>
        <Way name="Debian, Ubuntu and Mint">
          <p>
            Download the <Code>.deb</Code> and install it from the folder it's in. It asks whether to add sluis's apt repository, which brings the new versions.
          </p>
          <Commands label="Command to install the .deb">{["sudo apt install ./sluis_*_amd64.deb"]}</Commands>
        </Way>
        <Way name="Fedora">
          <p>Add sluis's dnf repository and install from it, with nothing to download first. dnf shows sluis's key and asks once whether to trust it.</p>
          <Commands label="Commands to install from the dnf repository">{["sudo curl -fsSL -o /etc/yum.repos.d/sluis.repo \\", "  https://smeding-cloud.github.io/sluis/rpm/sluis.repo", "sudo dnf install sluis"]}</Commands>
        </Way>
        <Way name="Anything else">
          <p>
            Download the <Code>.AppImage</Code>, one file that you open without installing it. If it says FUSE is missing, install <Code>fuse3</Code>.
          </p>
          <Commands label="Commands to open the AppImage">{["chmod +x sluis_*_amd64.AppImage", "./sluis_*_amd64.AppImage"]}</Commands>
        </Way>
      </>
    ),
    updates: (
      <>
        From the repositories, with <Code>sudo apt upgrade</Code> or <Code>sudo dnf upgrade</Code>: sluis only says that there's a new version. The AppImage updates itself, if it's in a folder you can write to.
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
    Fill in where your work is, and add a token that can read it. <b>How to get it</b>, beside the token, has the steps for each tool.
  </>,
  <>The first read starts by itself. Items show up as they come in, which can take a while for a big project.</>,
  <>
    To change items from sluis, add a <b>write token</b> later, in the same place. Without one, sluis only reads.
  </>,
];

export function GetSluis() {
  return (
    <footer id="download" className="bg-red px-[max(5vw,1rem)] pt-[clamp(4rem,9vw,8rem)] pb-10 text-cream">
      <div className={WIDTH}>
        <h2 className="text-[clamp(2rem,4.4vw,3.25rem)]">Get sluis</h2>
        <p className="mt-5 max-w-[60ch] text-[17px] leading-relaxed">Every file is on the page of the latest release on GitHub, under Assets.</p>
        <ul className="mt-10">
          {SYSTEMS.map(({ name, needs, action, install, updates, data }) => (
            <li key={name} className="grid gap-x-14 gap-y-7 border-t border-cream/35 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <div>
                <h3 className="text-2xl font-bold tracking-tight">{name}</h3>
                <p className="mt-2 max-w-[44ch]">{needs}</p>
                <a href={RELEASE} className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-cream px-5 font-semibold text-deep hover:bg-white">
                  {action} <ArrowUpRight className="size-4" aria-hidden />
                </a>
              </div>
              <div className="min-w-0 max-w-[68ch] leading-relaxed">
                {install}
                <dl className="mt-8 grid gap-x-6 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-y-3">
                  <dt className="font-semibold">Updates</dt>
                  <dd className="max-sm:mb-3">{updates}</dd>
                  <dt className="font-semibold">Your data</dt>
                  <dd>
                    <Code>{data}</Code>
                  </dd>
                </dl>
              </div>
            </li>
          ))}
          <li className="grid gap-x-14 gap-y-7 border-t border-cream/35 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div>
              <h3 className="text-2xl font-bold tracking-tight">The first start</h3>
              <p className="mt-2 max-w-[44ch]">The same on every system. sluis is empty until you connect a tool.</p>
            </div>
            <div className="min-w-0 max-w-[68ch] leading-relaxed">
              <Steps>{FIRST_START}</Steps>
              <p className="mt-6">GitHub is the newest of the three: not every change to an issue can be applied yet, and sluis tells you which can't.</p>
              <p className="mt-3">
                <a href="guides.html#connect" className="font-semibold underline decoration-cream/50 underline-offset-4 hover:decoration-cream">
                  See it done in the guide
                </a>
              </p>
            </div>
          </li>
        </ul>
        <BottomLinks />
      </div>
    </footer>
  );
}
