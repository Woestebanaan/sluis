/**
 * A PROTOTYPE's sample terminals (PLAN.md M31, which is planned and not built): what the
 * Terminals page and the menu's count draw until there's an api behind them. Nothing here
 * starts a container or reads one. It goes when the first box of M31 that has an api is built.
 */
import type { Kind, Source } from "@planner/core";

/** Running, running and rang its bell since I looked, or ended with the exit code its program gave. */
export type TerminalState = "running" | "wants-me" | "ended";

/** Where terminals run: a context of kubectl's own file that's switched on in Settings, with its namespace. */
export interface SampleCluster {
  name: string;
  namespace: string;
  /** Whether it answered when sluis last asked. */
  answers: boolean;
}

export const SAMPLE_CLUSTERS: SampleCluster[] = [
  { name: "homelab", namespace: "sluis", answers: true },
  { name: "sluis-minikube", namespace: "sluis", answers: true },
];

export interface SampleTerminal {
  id: string;
  /** The work item it was started for. A terminal without one is a plain shell. */
  item?: { id: string; shown: string; title: string; system: Source; type: string; kind: Kind };
  /** What starts in it, as Settings names it. */
  profile: string;
  image: string;
  /** The cluster it runs on, by its name in the settings. */
  cluster: string;
  /** The folder whose files were copied in, and how many; none is an empty folder. */
  copies?: { from: string; files: number };
  /** The secrets it got, by the names its environment has for them. */
  secrets: string[];
  network: string;
  state: TerminalState;
  /** How long ago it started, or ended. */
  age: string;
  exitCode?: number;
}

export const SAMPLE_TERMINALS: SampleTerminal[] = [
  {
    id: "t-18",
    item: { id: "jira:SHOP-18", shown: "SHOP-18", title: "Coupon field accepts expired codes", system: "jira", type: "Bug", kind: "bug" },
    profile: "Claude Code",
    image: "registry.example.com/dev/node:22",
    cluster: "homelab",
    copies: { from: "~/repos/shop", files: 214 },
    secrets: ["CLAUDE_CODE_OAUTH_TOKEN"],
    network: "DNS and 160.79.104.0/23 on 443",
    state: "wants-me",
    age: "12 min",
  },
  {
    id: "t-1207",
    item: { id: "ado:1207", shown: "#1207", title: "Retry failed card payments automatically", system: "azure-devops", type: "User Story", kind: "story" },
    profile: "Qwen Code",
    image: "registry.example.com/dev/node:22",
    cluster: "homelab",
    copies: { from: "~/repos/payments", files: 96 },
    secrets: ["OPENAI_API_KEY"],
    network: "DNS and 10.0.4.12 on 9931",
    state: "running",
    age: "41 min",
  },
  {
    id: "t-shell",
    profile: "Shell",
    image: "docker.io/library/debian:13",
    cluster: "sluis-minikube",
    secrets: [],
    network: "none",
    state: "running",
    age: "2 h",
  },
  {
    id: "t-14",
    item: { id: "jira:SHOP-14", shown: "SHOP-14", title: "Show the delivery date on the cart page", system: "jira", type: "Story", kind: "story" },
    profile: "Claude Code",
    image: "registry.example.com/dev/node:22",
    cluster: "homelab",
    copies: { from: "~/repos/shop", files: 214 },
    secrets: ["CLAUDE_CODE_OAUTH_TOKEN"],
    network: "DNS and 160.79.104.0/23 on 443",
    state: "ended",
    age: "3 h ago",
    exitCode: 0,
  },
];

/** What's in a terminal's folder, against what was copied in. */
export interface SampleFile {
  path: string;
  size: string;
  mark?: "new" | "changed";
}

export const SAMPLE_FILES: SampleFile[] = [
  { path: "src/checkout/coupons.ts", size: "4.1 kB", mark: "changed" },
  { path: "src/checkout/coupons.test.ts", size: "2.8 kB", mark: "changed" },
  { path: "notes/shop-18.md", size: "1.2 kB", mark: "new" },
  { path: "package.json", size: "1.9 kB" },
  { path: "src/checkout/cart.ts", size: "7.4 kB" },
  { path: "src/checkout/index.ts", size: "0.6 kB" },
];

/** How many rang their bell since I looked: the menu's count. */
export const SAMPLE_WANTS_ME = SAMPLE_TERMINALS.filter((terminal) => terminal.state === "wants-me").length;
