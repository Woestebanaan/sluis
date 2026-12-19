/**
 * The terminals I started, through their life (PLAN.md M31, "A terminal" and "A start, in the
 * order that held on Minikube"): a start on my click, the wait until its container is up, the
 * task's file and the word to go on, the hold on its stream while it runs (session.ts), its
 * end, and the look at the cluster that says it's gone. The table (packages/db's terminals.ts)
 * keeps what the cluster doesn't; the cluster is asked through packages/clusters and nothing
 * else (CLAUDE.md, hard rule 9).
 *
 * What starts, stops or removes one is a route on the public port, on my click (routes.ts). By
 * itself this only watches the terminals I started: it holds their streams, where a bell and an
 * end are seen, and looks at their clusters when sluis starts. The test of whether a cluster
 * holds a terminal to its network runs on my click in Settings too (`testNetwork`), and what it
 * and each terminal found is kept for the cluster: a start with a network of None or a list is
 * refused on one that doesn't hold it (PLAN.md M31, "Does the cluster hold the network?"). A kind is
 * tested on my click too (`testKind`; PLAN.md M33): a test container with its network tries each
 * address it needs, and what it found is kept for the kind and the cluster. A screen I allowed the
 * agent to read is the lines of the screen held here, with the value of every saved secret blanked
 * out (`readScreen`, for reads.ts; PLAN.md M33). It asks no cluster anything
 * while terminals are switched off but to remove one on my click, and none whose context isn't
 * switched on at the address a terminal was started on.
 *
 * A secret's value is read for a start, handed to the cluster, and kept nowhere here (hard
 * rule 7). The command and the setup are the kind's own lines, never an item's text: the task
 * goes in as a file, with my own words from New terminal's Context first, and a file that says
 * so when there's no task, since a harness's command reads it. The kind's config files, its
 * program's own settings, are written at their paths before the setup runs. Its network is the
 * one I chose in New terminal, or the kind's; a name in its list is looked up in its container
 * once it's up, as its programs would, and the addresses it finds are let through before its
 * setup runs (2026-12-18). The folders I added go in as copies (folders.ts), read at my Start and
 * refused when they hold what never reaches a container. The MCP servers I switched on for it,
 * each with the tools I ticked, are held while sluis holds it (mcp.ts), with one token for every terminal, made from the
 * settings' key and kept nowhere: it goes into the terminal's Secret like the secrets I added.
 * A server I added (PLAN.md M32, "In a terminal") is checked at my Start against its line and
 * the tools my last look at it saw, and its secrets are opened at each session a program opens,
 * from the settings in use: they go into that server's environment in the container, or to its
 * address from sluis, and nowhere else (hard rule 7). Its line comes from the api's MCP part,
 * handed in as `servers`. Its files come home as downloads, or into the folders they were copied
 * from on my Update originals (home.ts), and on nothing else.
 */
import { createHmac, randomBytes } from "node:crypto";
import { ClusterError, KubeconfigError, pathInside, sameAddress, type Clusters, type PodLook, type Progress, type ProgressWatch, type TerminalCluster, type TerminalSpec } from "@planner/clusters";
import { blankSecrets, type ClusterNetwork, type EnabledContext, fillSecrets, screenForAgent, kindAddresses, type KindTest, kindTestTried, kindTries, firstLines, type FolderLook, type HomeLook, type HomeResult, isSluisServer, MCP_TOKEN_NAME, mcpInUse, mcpServersOn, namesReach, networkChoosable, networkNames, networkNotHeldWords, networkOf, noTaskFile, type TerminalServerForm, PROPOSED_TASK_MAX, proposedTaskFile, type SettingsValues, START_WORDS_ROOM, TASK_FILE_LIMIT, taskFile, type Terminal, type TerminalFiles, type TerminalItem, terminalItemOf, terminalName, type TerminalProposal, type TerminalStart, variablesMissing, wordsTaskFile } from "@planner/core";
import {
  changeTerminal,
  deleteTerminal,
  decideTerminalProposal,
  insertTerminal,
  listSecrets,
  listTerminals,
  readClusterNetworks,
  readKindTests,
  writeKindTest,
  readTaskSource,
  readTerminalProposal,
  readTerminal,
  reopenTerminalProposal,
  readTerminalSecrets,
  readTerminalManifest,
  readTerminalTask,
  safeErrorText,
  terminalsIn,
  terminalView,
  writeClusterNetwork,
  type Db,
  type SettingsKeys,
  type StoredClusterNetwork,
  type StoredTerminal,
  type TerminalChange,
} from "@planner/db";
import { log } from "@planner/telemetry";
import type { EventHub } from "../events";
import type { NotificationQueue } from "../jobs";
import { COPIES_LIMIT_BYTES, copiesArchive, FolderRefusal, namesFor, readFolder, withHome, type CopyOf, type Guarded, type Manifest, type ReadFolder } from "./folders";
import { DOWNLOAD_LIMIT_BYTES, marksOf, rewriter, settle } from "./files";
import { homeLook, homeOf, homeWriter, lookHere } from "./home";
import { relayMcp, type McpAnswer, type McpOpen, type McpPassage, type McpRelay } from "./mcp";
import { openSession, type Session } from "./session";

type Look = HomeLook["files"][number];

export interface TerminalsDeps {
  db: Db;
  clusters: Clusters;
  /** The settings in use. */
  values: () => SettingsValues;
  /** The same as a terminal on the cluster at this address gets them: with this machine's address as that one reaches it (PLAN.md M38). Without it, as they're in use. */
  valuesFor?: (cluster: string) => Promise<SettingsValues>;
  /** What opens the secrets I added: the app's own window's side has both keys. */
  keys: SettingsKeys;
  events: EventHub;
  now?: () => Date;
  /** Told of the work a start still has to do after its answer, so a stop of sluis lets it finish (apps/desktop's writes.ts). */
  underWay?: (work: Promise<unknown>) => void;
  /** How long between two looks at a terminal that's coming up. A test's. */
  lookEveryMs?: number;
  /** How long until each next try at a cluster that didn't answer. A test's. */
  tryAgainMs?: readonly number[];
  /** What never goes into a container besides kubectl's files: sluis's data folder and the copies kept beside it (apps/desktop). */
  guarded?: () => Guarded[];
  /** The notifications' queue (M27, step 8): a bell or an end while no window looked. With a key, at most one such an hour. */
  notifications?: NotificationQueue;
  /** The endpoint of sluis's own MCP server in a terminal: in the desktop app, the agent's. Without it sluis's own can't be switched on. */
  mcp?: McpAnswer;
  /** The MCP servers I added, as a terminal gets them (apps/api's mcp-servers part). Without it none of them can be ticked. */
  servers?: TerminalServers;
}

/** The servers I added, as the api's MCP part hands them to the terminals' part, which can't import it. */
interface TerminalServers {
  /** A server's form for a container, the secrets it names and its tools as my last look saw them; or why it can't be. */
  terminalLine(name: string): Promise<{ form: TerminalServerForm; secrets: string[]; tools: string[] } | { problem: string }>;
  /** A passage for one session to a server at an address, its secrets filled in. */
  reach(url: string, headers: Readonly<Record<string, string>>): McpPassage;
}



/** Why something asked of a terminal isn't done, in words for the page, with the status its answer gets. */
export class TerminalRefusal extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 502,
    message: string,
  ) {
    super(message);
  }
}

export interface Terminals {
  list(): Promise<Terminal[]>;
  /** Starts one. Answers once the cluster took it; the rest of its start goes on by itself. */
  start(request: TerminalStart): Promise<Terminal>;
  /** Ends its program. Its container and its files stay. */
  stop(id: string): Promise<Terminal>;
  /** Removes it from its cluster and from the list. `forget` takes it from the list alone, for a cluster that can't be reached. */
  remove(id: string, options?: { forget?: boolean }): Promise<void>;
  /** I looked at it: it no longer wants me. */
  seen(id: string): Promise<void>;
  /** Its task's file, as it was written. */
  task(id: string): Promise<{ text: string; cut: string[] } | null>;
  /** The task's file an item would give a terminal started now: to read in New terminal before my Start. */
  taskOf(itemId: string): Promise<{ text: string; cut: string[] } | null>;
  /** A terminal the agent proposed, for its card in the chat panel. */
  proposal(id: string): Promise<TerminalProposal>;
  /** My Don't start: it waits no more. */
  decline(id: string): Promise<TerminalProposal>;
  /** A folder as it would be copied, for New terminal: refused, with why, as a start would refuse it. */
  folder(path: string): Promise<FolderLook>;
  /** The files under its /workspace, each marked against what went in. */
  files(id: string): Promise<TerminalFiles>;
  /** One file's bytes, passed on piece by piece. */
  fileOut(id: string, path: string, onPiece: (piece: Buffer) => Promise<void>): Promise<void>;
  /** An archive sluis wrote of what changed, of the files I ticked, or of all of /workspace with its `.git`, passed on piece by piece. */
  archiveOut(id: string, which: "changed" | "all" | "ticked", onPiece: (piece: Buffer) => Promise<void>, ticked?: readonly string[]): Promise<void>;
  /** Where each ticked file would go home, and what's there now: for Update originals' yes. Writes nothing. */
  homeLook(id: string, paths: readonly string[]): Promise<HomeLook>;
  /** Update originals, on my yes: the ticked files written into the folders they were copied from, over mine that changed since the start only when `overwrite` names them. */
  home(id: string, paths: readonly string[], overwrite: readonly string[]): Promise<HomeResult>;
  /** The hold on its stream, while there is one. */
  session(id: string): Session | undefined;
  /**
   * Whether a context's cluster holds a terminal to its network: a small test container there, on
   * my click in Settings, while the context is switched on at that address. What it found is kept
   * for the cluster; when it couldn't tell, why, beside what was known before.
   */
  testNetwork(context: EnabledContext): Promise<ClusterNetwork>;
  /** What was found last of each cluster's network, by a test or a terminal. */
  clusterNetworks(): Promise<StoredClusterNetwork[]>;
  /**
   * A kind tested on a cluster, on my click in Settings (PLAN.md M33, "A kind tested, on my
   * click"): a small container with the kind's network tries each address the kind needs. No
   * secret goes into it. What it found is kept for the kind and the cluster, and so is why it
   * couldn't run.
   */
  testKind(kind: string, context: EnabledContext): Promise<KindTest>;
  /** Every kind's last test on each cluster. */
  kindTests(): Promise<KindTest[]>;
  /**
   * The last lines of a terminal's screen as sluis keeps it, for a read I allowed the agent on my
   * click (PLAN.md M33; reads.ts): with the value of every secret saved under Secrets, and the MCP
   * servers' token, blanked out first. More than the terminal's own secrets, so one an MCP
   * server's command took in is blanked too. None is kept. `cant` when sluis holds no screen of it.
   */
  readScreen(id: string, lines: number): Promise<{ text: string; lines: number; blanked: number } | { cant: string }>;
  /** Looks at the cluster for every terminal that may still be there, and takes hold of the ones that are: when sluis starts, and when the settings change. */
  resume(): Promise<void>;
  /** Lets go of every stream. Stops no terminal. */
  close(): void;
}

export const TERMINALS_OFF = "Terminals are switched off. Switch them on in Settings, under Terminals.";
const CUT_SHORT = "sluis stopped while this terminal was starting, so it never got its files. Remove it and start it again.";
/** How much of what a terminal wrote before is asked of its cluster when sluis takes hold of it again. */
const WRITTEN_BEFORE_BYTES = 256 * 1024;
/** How long until the next try at a cluster that didn't answer: longer each time. */
const TRY_AGAIN_MS = [5000, 15_000, 60_000];
/** What a hold on the MCP servers says when its container can never take them: no program they need, or a /sluis they can't write in (packages/clusters' holdMcp). */
const CANT_EVER = /^Its image has no|couldn't take the MCP servers' pipes/;
/** A bell is written down at most this often: a program can ring many in a second. */
const BELL_EVERY_MS = 2000;

const jobName = (id: string) => `sluis-${id}`;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const newTerminalId = () => [...randomBytes(10)].map((byte) => ALPHABET[byte % ALPHABET.length]).join("");
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** What went wrong, as a refusal the page can say. Anything that isn't the cluster's or kubectl's file's is not for the page, and goes on as it is. */
function refusalOf(error: unknown): TerminalRefusal {
  if (error instanceof TerminalRefusal) return error;
  if (error instanceof KubeconfigError) return new TerminalRefusal(409, error.message);
  if (error instanceof ClusterError) return new TerminalRefusal(error.problem === "silent" || error.problem === "failed" ? 502 : 409, error.message);
  throw error;
}
const wordsOf = (error: unknown): string => (error instanceof TerminalRefusal || error instanceof KubeconfigError || error instanceof ClusterError ? error.message : `Something went wrong in sluis: ${safeErrorText(error)}`);

export function createTerminals(deps: TerminalsDeps): Terminals {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const lookEvery = deps.lookEveryMs ?? 1000;
  const tryAgain = deps.tryAgainMs ?? TRY_AGAIN_MS;
  /** How long until the next try after this many in a row: longer each time, up to the last. */
  const tryAgainAfter = (count: number) => tryAgain[Math.min(count, tryAgain.length - 1)] ?? lookEvery;
  const sessions = new Map<string, Session>();
  const watches = new Map<string, ProgressWatch>();
  /** Being brought up right now, by this process. */
  const comingUp = new Set<string>();
  /** Removed while something was still looking at it. */
  const removed = new Set<string>();
  /** A look at the cluster that's under way, so two reasons to look make one. */
  const looking = new Map<string, Promise<void>>();
  const tries = new Map<string, { count: number; timer: NodeJS.Timeout }>();
  const lastBell = new Map<string, number>();
  /** The holds on the MCP servers of the running terminals that have them, and the terminals whose image can't take them. */
  const relays = new Map<string, McpRelay>();
  const mcpCant = new Set<string>();
  /** How many holds in a row ended before they were ready, by terminal: the next is tried later each time. */
  const relayMisses = new Map<string, number>();
  // One token for every terminal's MCP servers: made from the settings' key, so it's the same after a restart and kept nowhere.
  const mcpToken = deps.keys.settings ? createHmac("sha256", deps.keys.settings).update("sluis: the token of the MCP servers in terminals").digest("hex") : undefined;
  let closing = false;
  let resumed = false;

  const announce = () => deps.events.publish({ type: "terminals.changed" });
  const change = async (id: string, what: TerminalChange): Promise<StoredTerminal | null> => {
    const row = await changeTerminal(db, id, what);
    if (row) announce();
    return row;
  };
  const fail = (id: string, said: string) => change(id, { state: "failed", stage: null, said });
  const stopRelay = (id: string) => {
    relays.get(id)?.stop();
    relays.delete(id);
  };
  const letGo = (id: string) => {
    stopRelay(id);
    relayMisses.delete(id);
    watches.get(id)?.stop();
    watches.delete(id);
    sessions.get(id)?.close();
    sessions.delete(id);
    const again = tries.get(id);
    if (again) clearTimeout(again.timer);
    tries.delete(id);
  };
  /** A look again later, longer each time: for a cluster that didn't answer, or a call to it that failed. */
  const tryAgainLater = (id: string) => {
    const before = tries.get(id);
    if (before) clearTimeout(before.timer);
    const count = before?.count ?? 0;
    const timer = setTimeout(() => void lookAgain(id), tryAgainAfter(count)).unref();
    tries.set(id, { count: count + 1, timer });
  };

  /**
   * The settings, while they let sluis reach this terminal's cluster; a refusal when they don't.
   * Also asked between the steps of a start, so one whose terminals or context were switched off
   * meanwhile goes no further and asks its cluster nothing more: its container then ends by
   * itself at the time it had to come up.
   */
  const stillOn = (terminal: Pick<StoredTerminal, "context" | "server">, removing = false): SettingsValues => {
    const values = deps.values();
    if (!values["terminals.enabled"] && !removing) throw new TerminalRefusal(409, TERMINALS_OFF);
    const enabled = values["terminals.clusters.contexts"].find((one) => one.name === terminal.context && sameAddress(one.server, terminal.server));
    if (!enabled) throw new TerminalRefusal(409, `The context ${terminal.context} isn't switched on at the address this terminal was started on, so sluis doesn't reach its cluster. Switch it on in Settings, under Terminals.`);
    return values;
  };
  /**
   * The cluster a terminal is on, while its context is still switched on at the address it was
   * started on. With terminals switched off only for a removal, on my click in Settings (rule 9:
   * off, none starts; what I started I can still take away).
   */
  const clusterOf = (terminal: Pick<StoredTerminal, "context" | "server">, removing = false): TerminalCluster => {
    const values = stillOn(terminal, removing);
    return deps.clusters.on(values["terminals.clusters.kubeconfig"], { name: terminal.context, server: terminal.server });
  };

  /** The kinds of terminal as one on this cluster gets them, their variables filled in. */
  const kindsFor = async (context: { server: string }) => (deps.valuesFor ? await deps.valuesFor(context.server) : deps.values())["terminals.kinds"];

  /** A terminal rang its bell or ended while no window looked at it: it wants me. */
  const wantsMe = (id: string): { rangAt?: Date } => (sessions.get(id)?.watched() ? {} : { rangAt: now() });
  /** Tells me through a notification, when the kind is on: what the queue says it won't take is only logged. */
  const tell = (row: StoredTerminal, what: "bell" | "ended" | "failed", code?: number) => {
    if (!deps.notifications) return;
    const job = { kind: "terminal" as const, terminalId: row.id, name: terminalName(terminalView(row)), what, ...(code === undefined ? {} : { code }) };
    void deps.notifications.queueNotification(job, what === "bell" ? `terminal-bell:${row.id}` : undefined).catch((error: unknown) => log.warn(`A terminal's notification couldn't be queued: ${safeErrorText(error)}`));
  };
  const rang = (id: string) => {
    if (sessions.get(id)?.watched()) return;
    const at = now().getTime();
    if (at - (lastBell.get(id) ?? 0) < BELL_EVERY_MS) return;
    lastBell.set(id, at);
    void change(id, { rangAt: new Date(at) })
      .then((row) => row && tell(row, "bell"))
      .catch((error: unknown) => log.warn(`A terminal's bell couldn't be written down: ${safeErrorText(error)}`));
  };

  /** How far sluis's lines are, written down. */
  const took = async (id: string, progress: Progress): Promise<void> => {
    const row = await readTerminal(db, id);
    if (!row) return;
    if (progress.exit !== undefined) {
      if (row.state !== "starting" && row.state !== "running") return;
      const unseen = wantsMe(id);
      if (!progress.running) {
        const failed = await change(id, { state: "failed", stage: null, endedAt: now(), exitCode: progress.exit, said: `The setup ended with an error (${progress.exit}), so the program wasn't started. What it wrote is on the screen.`, ...unseen });
        if (failed && unseen.rangAt) tell(failed, "failed");
        stopRelay(id);
        return;
      }
      stopRelay(id);
      const ended = await change(id, { state: "ended", stage: null, said: null, endedAt: now(), exitCode: progress.exit, ranTooLong: progress.tooLong, ...unseen });
      if (ended && unseen.rangAt) tell(ended, "ended", progress.exit);
    } else if (progress.running && row.state === "starting") await change(id, { state: "running", stage: null, said: null });
  };

  const lookIn = (id: string, ms: number) => {
    if (closing || removed.has(id)) return;
    void sleep(ms).then(() => lookAgain(id));
  };
  const lookSoon = (id: string) => lookIn(id, lookEvery);

  /** Takes hold of a terminal's stream. When it's over without sluis having let go, the cluster is asked what became of it. */
  const hold = (id: string, cluster: TerminalCluster, pod: string, before?: string): Session => {
    sessions.get(id)?.close();
    const session = openSession(cluster.attach(pod), { ...(before ? { before } : {}), onBell: () => rang(id) });
    sessions.set(id, session);
    void session.closed.then(() => {
      if (sessions.get(id) !== session) return;
      sessions.delete(id);
      lookSoon(id);
    });
    return session;
  };

  /** Hears when the command starts and when it ends. A watch that's over without having said the end has the cluster asked again. */
  const follow = (id: string, cluster: TerminalCluster, pod: string) => {
    watches.get(id)?.stop();
    let saidTheEnd = false;
    const watch = cluster.watch(pod, (progress) => {
      if (progress.exit !== undefined) saidTheEnd = true;
      void took(id, progress).catch((error: unknown) => log.warn(`What a terminal's program did couldn't be written down: ${safeErrorText(error)}`));
    });
    watches.set(id, watch);
    void watch.ended.then(() => {
      if (watches.get(id) !== watch) return;
      watches.delete(id);
      if (!saidTheEnd) lookSoon(id);
    });
  };

  /**
   * Holds the MCP servers of a running terminal that has them, once its files are in. A hold
   * that ends while the terminal runs has the cluster asked again: soon after one that held,
   * later each time after one that ended before it was ready. One whose container can't take
   * them says so on its screen and isn't tried again.
   */
  /**
   * The way to a server I added for one session a program opened: its line from the settings in
   * use, and its secrets opened now, as a terminal's are, to go into its environment in the
   * container or to its address from here. Throws with the words the program is shown.
   */
  const openServer: McpOpen = async (server) => {
    if (!deps.servers) throw new Error("sluis can't reach the MCP servers you added from here.");
    const line = await deps.servers.terminalLine(server);
    if ("problem" in line) throw new Error(line.problem);
    const opened = await readTerminalSecrets(db, deps.keys, line.secrets);
    if (opened.problems.length > 0) throw new Error(opened.problems.join(" "));
    const filled = (texts: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, fillSecrets(text, opened.values)]));
    const { form } = line;
    if (form.how === "address") return { how: "address", passage: deps.servers.reach(fillSecrets(form.url, opened.values), filled(form.headers)) };
    return { how: "command", command: { command: form.command, args: form.args, env: filled(form.env) }, hide: new Map([...opened.values].map(([name, value]) => [value, name])) };
  };

  const relay = async (id: string, cluster: TerminalCluster, pod: string, mcp: StoredTerminal["mcp"]): Promise<void> => {
    if (mcpServersOn(mcp).length === 0 || !mcpToken || mcpCant.has(id) || closing) return;
    stopRelay(id);
    const row = await readTerminal(db, id);
    if (!row) return;
    const held = relayMcp(cluster, pod, { mcp, token: mcpToken, ...(deps.mcp ? { answer: deps.mcp } : {}), open: openServer, terminal: terminalName(terminalView(row)) });
    relays.set(id, held);
    const cant = await held.ready;
    if (relays.get(id) !== held) return;
    if (cant && CANT_EVER.test(cant)) {
      mcpCant.add(id);
      relayMisses.delete(id);
      stopRelay(id);
      sessions.get(id)?.say([`[sluis] MCP     ${cant} The program runs without them.`]);
      return;
    }
    if (cant) relayMisses.set(id, (relayMisses.get(id) ?? 0) + 1);
    else relayMisses.delete(id);
    void held.ended.then(() => {
      if (relays.get(id) !== held) return;
      relays.delete(id);
      const misses = relayMisses.get(id) ?? 0;
      if (misses === 0) lookSoon(id);
      else lookIn(id, tryAgainAfter(misses - 1));
    });
  };

  /** Whether the cluster holds this terminal to its network, tried once and written down. */
  const tryNetwork = async (id: string, cluster: TerminalCluster, pod: string) => {
    try {
      const held = await cluster.holdsNetwork(pod);
      if (held === undefined) return;
      const row = await change(id, { networkHeld: held });
      // What it found goes for its cluster too: New terminal and Settings go by it from now on.
      if (row) await writeClusterNetwork(db, { context: row.context, server: row.server, held, at: now().toISOString(), by: "terminal" });
    } catch {
      // Not known, then: the page says nothing about it.
    }
  };

  /**
   * One look at the cluster for one terminal, and what follows from it: gone, still coming up,
   * or up, in which case sluis takes hold of its stream and hears how far its lines are.
   */
  const look = async (id: string): Promise<void> => {
    // A look that was waiting for its time when sluis let go of everything asks nothing.
    if (closing || removed.has(id)) return;
    const row = await readTerminal(db, id);
    if (!row || row.state === "gone" || closing || removed.has(id) || comingUp.has(id)) return;
    let cluster: TerminalCluster;
    try {
      cluster = clusterOf(row);
    } catch {
      // Not mine to reach as the settings are now: nothing is asked, and nothing is held.
      letGo(id);
      return;
    }
    let seen: PodLook;
    try {
      seen = await cluster.lookAt(jobName(id));
    } catch (error) {
      if (!(error instanceof ClusterError || error instanceof KubeconfigError)) throw error;
      tryAgainLater(id);
      return;
    }
    if (seen.stage === "gone" || seen.stage === "over") {
      letGo(id);
      await change(id, { state: "gone", stage: null, goneAt: now() });
      return;
    }
    if (seen.stage !== "up" || !seen.pod) {
      tries.delete(id);
      if (row.state === "starting") await fail(id, CUT_SHORT);
      return;
    }
    const { pod } = seen;
    let progress: Progress;
    try {
      progress = await cluster.progress(pod);
    } catch (error) {
      // Up, but the question didn't get through: asked again later, as a cluster that didn't answer is, so a running terminal isn't left unheld.
      if (!(error instanceof ClusterError || error instanceof KubeconfigError)) throw error;
      tryAgainLater(id);
      return;
    }
    tries.delete(id);
    if (!sessions.has(id)) {
      // The screen again, from what's left of it: sluis's own first lines, which no cluster kept, and then what the cluster's log has.
      const given = firstLines(terminalView(row), (await readTerminalTask(db, id))?.cut).join("\n");
      const written = await cluster.writtenBefore(pod, WRITTEN_BEFORE_BYTES).catch(() => "");
      hold(id, cluster, pod, `${given}\n${written}`);
    }
    // Never told to go on: whoever was bringing it up is gone. One that was told is setting up, however long that takes.
    if (row.state === "starting" && row.stage !== "settingUp" && !progress.running && progress.exit === undefined) {
      await fail(id, CUT_SHORT);
      return;
    }
    await took(id, progress);
    if (progress.exit === undefined && !watches.has(id)) follow(id, cluster, pod);
    if (progress.exit === undefined && !relays.has(id)) await relay(id, cluster, pod, row.mcp);
  };
  const lookAgain = (id: string): Promise<void> => {
    const under = looking.get(id);
    if (under) return under;
    const work = look(id)
      .catch((error: unknown) => log.warn(`A look at a terminal's cluster failed: ${wordsOf(error)}`))
      .finally(() => looking.delete(id));
    looking.set(id, work);
    return work;
  };

  /** Waits until the cluster has the container up, saying where it is meanwhile. Nothing when it failed, or was removed while waiting. */
  const untilUp = async (terminal: StoredTerminal, cluster: TerminalCluster): Promise<string | undefined> => {
    const { id } = terminal;
    let last = "";
    let silent = 0;
    for (;;) {
      if (closing || removed.has(id)) return undefined;
      stillOn(terminal);
      let seen: PodLook;
      try {
        seen = await cluster.lookAt(jobName(id));
        silent = 0;
      } catch (error) {
        silent += 1;
        if (silent >= 5) throw error;
        await sleep(lookEvery);
        continue;
      }
      if (seen.stage === "up" && seen.pod) {
        await change(id, { pod: seen.pod, said: null });
        return seen.pod;
      }
      if (seen.stage === "stuck") {
        await change(id, { state: "failed", stage: null, said: seen.said ?? "The cluster couldn't start its container, and didn't say why.", ...(seen.pod ? { pod: seen.pod } : {}) });
        return undefined;
      }
      if (seen.stage === "over" || seen.stage === "gone") {
        await fail(id, `Its container was gone before it started${seen.said ? `: ${seen.said}` : "."}`);
        return undefined;
      }
      const stage = seen.stage === "fetching" ? "fetching" : "waiting";
      const key = `${stage}|${seen.said ?? ""}|${seen.pod ?? ""}`;
      if (key !== last) {
        last = key;
        if (!(await change(id, { stage, said: seen.said ?? null, ...(seen.pod ? { pod: seen.pod } : {}) }))) return undefined;
      }
      await sleep(lookEvery);
    }
  };

  /** What never goes into a container: sluis's own, and kubectl's files with what they point at. */
  const guardedNow = async (files: readonly string[], sensitive?: readonly string[]): Promise<Guarded[]> => {
    let kubectl = sensitive;
    if (!kubectl) {
      try {
        kubectl = (await deps.clusters.read(files)).sensitive;
      } catch {
        // kubectl's files can't be read: they're guarded by their own paths, at least.
        kubectl = files.map((file) => withHome(file));
      }
    }
    return [...(deps.guarded?.() ?? []), ...kubectl.map((file) => ({ path: file, what: "kubectl's file or a file it points at" }))];
  };

  /** The folders of a start, read: refused as a whole when one is, or when together they're more than a terminal takes. */
  const readCopies = async (wanted: TerminalStart["folders"], guarded: readonly Guarded[]): Promise<CopyOf[]> => {
    const read: ReadFolder[] = [];
    for (const one of wanted) {
      try {
        read.push(await readFolder(one.path, guarded));
      } catch (error) {
        if (error instanceof FolderRefusal) throw new TerminalRefusal(400, `${error.message} Nothing was started.`);
        throw error;
      }
    }
    if (new Set(read.map((folder) => folder.path)).size !== read.length) throw new TerminalRefusal(400, "A folder is listed twice. Leave one of them out.");
    const total = read.reduce((sum, folder) => sum + folder.bytes, 0);
    if (total > COPIES_LIMIT_BYTES) throw new TerminalRefusal(400, `The folders are ${Math.round(total / 1_000_000)} MB together, which is more than the ${COPIES_LIMIT_BYTES / 1_000_000} MB a terminal takes. Leave one out. Nothing was started.`);
    const names = namesFor(read);
    return read.map((folder, index) => ({ folder, name: names[index] ?? folder.name, withSignIns: wanted[index]?.withSignIns === true }));
  };

  /** The rest of a start, after the cluster took it: up, sluis's lines on the screen, the copies, the config files and the task's file in, and the word to go on. */
  /**
   * The names in a terminal's network, looked up as it sees them: in its container, by the
   * cluster's name server (2026-12-18: "the network settings should be from the perspective of
   * the terminal"). Their addresses are let through before its setup runs. A name it can't find
   * reaches nothing, and its first lines say so; nothing else of it is held up by that.
   */
  const letNamesThrough = async (terminal: StoredTerminal, cluster: TerminalCluster, pod: string): Promise<{ found: Map<string, string[]>; said?: string }> => {
    const choice = { network: terminal.profile.network, addresses: terminal.profile.addresses ?? [] };
    const names = networkNames(choice);
    if (names.length === 0) return { found: new Map() };
    let found: Map<string, string[]>;
    try {
      found = await cluster.lookUp(pod, names);
    } catch (error) {
      return { found: new Map(), said: `Its names weren't looked up, so it reaches none of them: ${wordsOf(error)}` };
    }
    await cluster.allow(jobName(terminal.id), namesReach(choice, found));
    return { found };
  };

  const bringUp = async (terminal: StoredTerminal, cluster: TerminalCluster, task: { text: string; cut: string[] } | undefined, copies: readonly CopyOf[]): Promise<void> => {
    const { id } = terminal;
    comingUp.add(id);
    // Before each step: terminals, or this one's context, may have been switched off meanwhile.
    const on = () => stillOn(terminal);
    try {
      const pod = await untilUp(terminal, cluster);
      if (!pod) return;
      on();
      const session = hold(id, cluster, pod);
      await session.opened;
      const names = await letNamesThrough(terminal, cluster, pod);
      on();
      session.say([...firstLines(terminalView(terminal), task?.cut, names.found), ...(names.said ? [`[sluis]          ${names.said}`] : [])]);
      await change(id, { stage: "copying" });
      if (copies.length > 0) {
        on();
        const manifest: Manifest = [];
        await cluster.copyIn(pod, copiesArchive(copies, manifest));
        await change(id, { manifest });
      }
      on();
      // The kind's config files, as it was at the start: before the setup, which may read them.
      for (const file of terminal.profile.files ?? []) await cluster.writeConfigFile(pod, file.path, file.text);
      // A file with no task says so, since a harness's command reads it.
      await cluster.writeTask(pod, (task ?? noTaskFile(now().toISOString())).text);
      // /sluis/mcp.json is in every container, so a kind's command can name it with every server off; only then may it fail.
      await cluster.writeMcp(pod, mcpServersOn(terminal.mcp)).catch((error: unknown) => {
        if (mcpServersOn(terminal.mcp).length > 0) throw error;
      });
      on();
      await relay(id, cluster, pod, terminal.mcp);
      on();
      // From here it runs as long as its kind lets it: the cluster no longer ends it at the time it had to come up.
      await cluster.cameUp(jobName(id));
      await cluster.go(pod);
      await change(id, { stage: "settingUp" });
      // Told to go on, it runs: switched off just now, sluis holds nothing of it until they're on again.
      try {
        on();
      } catch {
        letGo(id);
        return;
      }
      follow(id, cluster, pod);
      void tryNetwork(id, cluster, pod);
    } catch (error) {
      // A stop of sluis isn't the terminal's failure: the next start of sluis looks at it and says what became of it.
      if (!removed.has(id) && !closing) await fail(id, wordsOf(error)).catch(() => undefined);
      // Switched off meanwhile: nothing of it stays held.
      if (error instanceof TerminalRefusal) letGo(id);
      else if (!(error instanceof ClusterError || error instanceof KubeconfigError)) log.error(`A terminal's start failed: ${safeErrorText(error)}`);
    } finally {
      comingUp.delete(id);
    }
  };

  const mine = async (id: string): Promise<StoredTerminal> => {
    const row = await readTerminal(db, id);
    if (!row) throw new TerminalRefusal(404, "There's no such terminal. It was removed, or the address is wrong.");
    return row;
  };

  /** A terminal whose container is there to be asked: up, and not gone. */
  const reachable = async (id: string): Promise<{ cluster: TerminalCluster; pod: string }> => {
    const row = await mine(id);
    if (row.state === "gone") throw new TerminalRefusal(409, "Its container is gone, and its files with it.");
    if (!row.pod || comingUp.has(id)) throw new TerminalRefusal(409, "It's still starting: its files are there once it runs.");
    return { cluster: clusterOf(row), pod: row.pod };
  };

  let stopHearing: () => void = () => undefined;
  const resume = (): Promise<void> => terminals.resume();

  /** Each ticked file, with where it would go home and what's there: from the container's list as it is now. */
  const looksOf = async (id: string, paths: readonly string[]): Promise<Look[]> => {
    const row = await mine(id);
    const listed = await terminals.files(id);
    if (listed.cant) throw new TerminalRefusal(409, listed.cant);
    const marks = new Map(listed.files.map((file) => [file.path, file.mark]));
    return homeLook(row.folders, await readTerminalManifest(db, id), marks, paths);
  };

  const terminals: Terminals = {
    list: async () => (await listTerminals(db)).map(terminalView),

    testNetwork: async (context) => {
      const values = deps.values();
      if (!values["terminals.enabled"]) throw new TerminalRefusal(409, TERMINALS_OFF);
      const enabled = values["terminals.clusters.contexts"].find((one) => one.name === context.name && sameAddress(one.server, context.server));
      if (!enabled) throw new TerminalRefusal(409, `${context.name} isn't switched on at ${context.server}. Switch it on in Settings, under Terminals.`);
      let found: ClusterNetwork;
      try {
        found = { held: await deps.clusters.on(values["terminals.clusters.kubeconfig"], enabled).testNetwork(), at: now().toISOString(), by: "test" };
      } catch (error) {
        if (!(error instanceof ClusterError || error instanceof KubeconfigError)) throw error;
        found = { said: error.message, at: now().toISOString(), by: "test" };
      }
      await writeClusterNetwork(db, { context: enabled.name, server: enabled.server, ...found });
      // As kept: a test that couldn't tell leaves what was known before.
      const kept = (await readClusterNetworks(db)).find((one) => one.context === enabled.name && sameAddress(one.server, enabled.server));
      if (!kept) return found;
      const { context: _context, server: _server, ...network } = kept;
      return network;
    },

    clusterNetworks: () => readClusterNetworks(db),

    testKind: async (name, context) => {
      const values = deps.values();
      if (!values["terminals.enabled"]) throw new TerminalRefusal(409, TERMINALS_OFF);
      const enabled = values["terminals.clusters.contexts"].find((one) => one.name === context.name && sameAddress(one.server, context.server));
      if (!enabled) throw new TerminalRefusal(409, `${context.name} isn't switched on at ${context.server}. Switch it on in Settings, under Terminals.`);
      const kind = (await kindsFor(enabled)).find((one) => one.name.toLowerCase() === name.toLowerCase());
      if (!kind) throw new TerminalRefusal(404, `There's no kind of terminal named ${name}. Look at the kinds again.`);
      const missing = variablesMissing(kind);
      if (missing) throw new TerminalRefusal(409, missing);
      const addresses = kindAddresses(kind.files, kind);
      const held = (await readClusterNetworks(db)).find((one) => one.context === enabled.name && sameAddress(one.server, enabled.server))?.held;
      const base = { kind: kind.name, context: enabled.name, server: enabled.server, network: kind.network, ...(held === undefined ? {} : { held }) };
      let test: KindTest;
      try {
        const tries = kindTries(addresses);
        const found = tries.length === 0 ? [] : await deps.clusters.on(values["terminals.clusters.kubeconfig"], enabled).testKind({ choice: { network: kind.network, addresses: kind.addresses }, tries });
        test = { ...base, tried: kindTestTried(addresses, found), at: now().toISOString() };
      } catch (error) {
        if (!(error instanceof ClusterError || error instanceof KubeconfigError)) throw error;
        test = { ...base, tried: [], said: error.message, at: now().toISOString() };
      }
      await writeKindTest(db, test);
      return test;
    },

    kindTests: () => readKindTests(db),

    readScreen: async (id, wanted) => {
      const session = sessions.get(id);
      if (!session) return { cant: "sluis keeps no screen of it now: it doesn't hold the terminal, because it was removed or its cluster doesn't answer. The person can open it on the Terminals page." };
      const opened = await readTerminalSecrets(db, deps.keys, (await listSecrets(db)).map((secret) => secret.name));
      const secrets = [...opened.values].map(([name, value]) => ({ name, value }));
      if (mcpToken) secrets.push({ name: MCP_TOKEN_NAME, value: mcpToken });
      const blanked = blankSecrets(session.lines().join("\n"), secrets);
      const read = screenForAgent(blanked.text.split("\n"), wanted);
      return { text: read.text, lines: read.lines, blanked: blanked.blanked };
    },

    start: async (request) => {
      const values = deps.values();
      if (!values["terminals.enabled"]) throw new TerminalRefusal(409, TERMINALS_OFF);
      if (!values["terminals.kinds"].some((kind) => kind.name === request.kind)) throw new TerminalRefusal(404, `There's no kind of terminal named ${request.kind}. Settings, under Terminals, lists the kinds.`);
      const context = values["terminals.clusters.contexts"].find((one) => one.name === request.context);
      if (!context) throw new TerminalRefusal(409, `${request.context} isn't a cluster you switched on. Switch it on in Settings, under Terminals.`);
      const profile = (await kindsFor(context)).find((kind) => kind.name === request.kind);
      if (!profile) throw new TerminalRefusal(409, `The kind ${request.kind} changed just now. Look at it, and start again.`);

      // The kind's secrets, less the ones left out of this start, and the ones added to it alone.
      const without = new Set(request.without);
      const secrets = [...profile.secrets.filter((secret) => !without.has(secret.as)), ...request.secrets];
      if (new Set(secrets.map((secret) => secret.as)).size !== secrets.length) throw new TerminalRefusal(400, "Two secrets have the same name in the container. Leave one of them out.");

      // The network: the one chosen for this start, or the kind's (2026-12-18). A name in its list is looked up in the container, once it's up (bringUp).
      const network = request.network ? { network: request.network, addresses: request.network === "addresses" ? (request.addresses ?? []) : [] } : { network: profile.network, addresses: profile.addresses };
      // The variables the kind names are filled in, for this cluster; one that's still named has no value.
      const missing = variablesMissing({ ...profile, ...network });
      if (missing) throw new TerminalRefusal(409, `${missing} Nothing was started.`);
      // A cluster that doesn't hold a terminal to its network: None and a list would promise what it doesn't keep.
      const found = (await readClusterNetworks(db)).find((one) => one.context === context.name && sameAddress(one.server, context.server));
      if (!networkChoosable(network.network, found)) throw new TerminalRefusal(409, `${networkNotHeldWords(context.name)} Choose the internet for this start, or test the cluster again in Settings, under Terminals, once it has one. Nothing was started.`);

      // The MCP servers sluis passes through, each with its tools that are on: what I ticked for this start, and none unless I did.
      const mcp = mcpInUse(request.mcp ?? {});
      const mcpOn = mcpServersOn(mcp).length > 0;
      if (mcp.sluis && !deps.mcp) throw new TerminalRefusal(409, "sluis's MCP server isn't running here, since its agent is off. Switch it off for this start, or start sluis with its agent.");
      if (mcpOn && !mcpToken) throw new TerminalRefusal(409, "This part of sluis has no key to make its MCP servers' token with. Switch them off for this start.");
      // sluis's own: none of the tools I switched off in Settings › AI › MCP servers (its endpoint wouldn't offer them anyway).
      const sluisOff = (mcp.sluis ?? []).filter((tool) => values["ai.mcp.sluisToolsOff"].includes(tool));
      if (sluisOff.length > 0) throw new TerminalRefusal(409, `sluis's MCP server has ${sluisOff.join(", ")} switched off, in Settings, under AI, MCP servers. Untick ${sluisOff.length > 1 ? "them" : "it"} for this start, or switch ${sluisOff.length > 1 ? "them" : "it"} on there. Nothing was started.`);
      // A server I added: in the settings in use, with the tools I ticked among those my last look saw, and the secrets it names saved.
      for (const server of mcpServersOn(mcp).filter((name) => !isSluisServer(name))) {
        if (!deps.servers) throw new TerminalRefusal(409, `sluis can't pass ${server} through here. Switch it off for this start.`);
        const line = await deps.servers.terminalLine(server);
        if ("problem" in line) throw new TerminalRefusal(409, `${line.problem} Nothing was started.`);
        const unseen = (mcp[server] ?? []).filter((tool) => !line.tools.includes(tool));
        if (unseen.length > 0) throw new TerminalRefusal(409, `sluis's last look at ${server} didn't see ${unseen.join(", ")}. Look at it again in Settings, under AI, MCP servers, then tick its tools again. Nothing was started.`);
        const named = await readTerminalSecrets(db, deps.keys, line.secrets);
        if (named.problems.length > 0) throw new TerminalRefusal(409, `${server}: ${named.problems.join(" ")} Nothing was started.`);
      }

      // The agent's proposal I started this from: its text is read here, as it was kept, and never taken from the page.
      const proposal = request.proposal ? await readTerminalProposal(db, request.proposal) : undefined;
      if (proposal === null) throw new TerminalRefusal(404, "That proposed terminal isn't there any more. Ask the agent again, or start one in New terminal.");
      if (proposal && proposal.status !== "waiting") throw new TerminalRefusal(409, proposal.status === "started" ? "That proposed terminal was started already. It's in the list of terminals." : "You chose not to start that proposed terminal. Ask the agent again to start it after all.");

      let item: TerminalItem | undefined;
      let task: { text: string; cut: string[] } | undefined;
      const words = request.words?.trim() ?? "";
      if (request.itemId) {
        const source = await readTaskSource(db, request.itemId);
        if (!source) throw new TerminalRefusal(404, `There's no synced item with the id ${request.itemId}, so there's no task to give the terminal. Check the id, or run a sync if it's new.`);
        item = terminalItemOf(source.item);
        // With a proposal's text or my own words in front of it, the item's part has that much less room.
        const before = (proposal ? PROPOSED_TASK_MAX + 1_000 : 0) + (words ? START_WORDS_ROOM : 0);
        task = taskFile(source, { at: now().toISOString(), ...(before > 0 ? { limit: TASK_FILE_LIMIT - before } : {}) });
      }
      if (proposal) task = proposedTaskFile(proposal.task, now().toISOString(), task);
      if (words) task = wordsTaskFile(words, now().toISOString(), task);

      const files = values["terminals.clusters.kubeconfig"];
      let cluster: TerminalCluster;
      let namespace: string;
      let copies: CopyOf[];
      try {
        const kubectl = await deps.clusters.read(files);
        copies = await readCopies(request.folders, await guardedNow(files, kubectl.sensitive));
        const described = kubectl.contexts.find((one) => one.name === context.name);
        if (!described) throw new TerminalRefusal(409, `kubectl's file no longer has the context ${context.name}. Look at Settings, under Terminals.`);
        if (described.cant) throw new TerminalRefusal(409, `sluis can't use the context ${context.name}: ${described.cant}`);
        if (!sameAddress(described.server, context.server)) throw new TerminalRefusal(409, `kubectl's file now has another address for ${context.name} than the one you switched on. Switch it on again in Settings, under Terminals, if that's right.`);
        namespace = described.namespace;
        cluster = deps.clusters.on(files, context);
        const there = await cluster.look();
        if (there.state === "notReady") throw new TerminalRefusal(409, `The namespace ${namespace} of ${context.name} isn't made ready for terminals. Settings, under Terminals, says how.`);
        if (there.state !== "ready") throw new TerminalRefusal(there.state === "silent" ? 502 : 409, there.said ?? `The cluster of ${context.name} doesn't answer.`);
      } catch (error) {
        throw refusalOf(error);
      }

      const opened = await readTerminalSecrets(db, deps.keys, secrets.map((secret) => secret.secret));
      if (opened.problems.length > 0) throw new TerminalRefusal(409, `${opened.problems.join(" ")} Nothing was started.`);

      const id = newTerminalId();
      // A proposal starts once: it's taken here, in one step, before anything reaches the cluster, so a second Start at the same moment is refused. A start the cluster doesn't take gives it back.
      if (proposal && !(await decideTerminalProposal(db, proposal.id, { status: "started", terminalId: id }, now()))) {
        throw new TerminalRefusal(409, "That proposed terminal isn't waiting any more: it was started or declined meanwhile. The list of terminals has it if it started.");
      }
      const giveBack = async () => {
        if (proposal) await reopenTerminalProposal(db, proposal.id, id).catch(() => undefined);
      };
      const keepSeconds = Math.round(values["terminals.removeAfterHours"] * 3600);
      let row: StoredTerminal;
      try {
        row = await insertTerminal(db, {
          id,
          // The kind as it was, with this start's network.
          profile: { ...profile, ...network },
          secrets,
          mcp,
          context: context.name,
          server: context.server,
          namespace,
          folders: copies.map(({ folder, name }) => ({ name, path: folder.path, files: folder.files, bytes: folder.bytes })),
          keepSeconds,
          startedAt: now(),
          ...(item ? { item } : {}),
          ...(task ? { task: task.text, taskCut: task.cut } : {}),
        });
      } catch (error) {
        await giveBack();
        throw error;
      }
      // The only place a secret's value is: handed to the cluster here, and dropped with this object.
      const spec: TerminalSpec = {
        name: jobName(id),
        image: profile.image,
        setup: profile.setup,
        command: profile.command,
        keepSeconds,
        secrets: { ...Object.fromEntries(secrets.map((secret) => [secret.as, opened.values.get(secret.secret) ?? ""])), ...(mcpOn && mcpToken ? { [MCP_TOKEN_NAME]: mcpToken } : {}) },
        network: networkOf(network),
        ...(profile.longestRunHours ? { longestRunSeconds: Math.round(profile.longestRunHours * 3600) } : {}),
        ...(profile.memoryGb ? { memoryGb: profile.memoryGb } : {}),
        ...(profile.processors ? { processors: profile.processors } : {}),
      };
      try {
        await cluster.start(spec);
      } catch (error) {
        await deleteTerminal(db, id);
        await giveBack();
        throw refusalOf(error);
      }
      announce();
      const rest = bringUp(row, cluster, task, copies);
      deps.underWay?.(rest);
      return terminalView(row);
    },

    stop: async (id) => {
      const row = await mine(id);
      if (row.state !== "running" && row.state !== "starting") throw new TerminalRefusal(409, "Its program isn't running, so there's nothing to stop.");
      if (!row.pod || comingUp.has(id)) throw new TerminalRefusal(409, "It hasn't come up yet, so there's no program to stop. Remove it to end its start.");
      try {
        await clusterOf(row).stop(row.pod);
      } catch (error) {
        throw refusalOf(error);
      }
      const stopped = await change(id, { stopped: true });
      return terminalView(stopped ?? row);
    },

    remove: async (id, options = {}) => {
      const row = await mine(id);
      removed.add(id);
      try {
        if (!options.forget && row.state !== "gone") await clusterOf(row, true).remove(jobName(id));
      } catch (error) {
        removed.delete(id);
        const refusal = refusalOf(error);
        throw new TerminalRefusal(refusal.status, `${refusal.message} It's still on its cluster, which removes it by itself once its time is over. You can take it off the list alone.`);
      }
      letGo(id);
      await deleteTerminal(db, id);
      lastBell.delete(id);
      announce();
    },

    seen: async (id) => {
      const row = await mine(id);
      if (row.rangAt && (!row.seenAt || row.seenAt < row.rangAt)) await change(id, { seenAt: now() });
    },

    task: async (id) => {
      await mine(id);
      return readTerminalTask(db, id);
    },

    proposal: async (id) => {
      const proposal = await readTerminalProposal(db, id);
      if (!proposal) throw new TerminalRefusal(404, "That proposed terminal isn't there any more: a reset took it. Ask the agent again.");
      return proposal;
    },

    decline: async (id) => {
      const declined = await decideTerminalProposal(db, id, { status: "declined" }, now());
      if (declined) return declined;
      const proposal = await readTerminalProposal(db, id);
      if (!proposal) throw new TerminalRefusal(404, "That proposed terminal isn't there any more: a reset took it.");
      throw new TerminalRefusal(409, proposal.status === "started" ? "That proposed terminal was started already. Stop or remove it in Terminals." : "That proposed terminal isn't waiting any more.");
    },

    taskOf: async (itemId) => {
      const source = await readTaskSource(db, itemId);
      return source ? taskFile(source, { at: now().toISOString() }) : null;
    },

    files: async (id) => {
      const { cluster, pod } = await reachable(id);
      try {
        const listed = await cluster.listFiles(pod);
        if (listed.cant) return { files: [], removed: [], more: false, cant: listed.cant };
        const manifest = await readTerminalManifest(db, id);
        const { files, removed, check } = marksOf(manifest, listed.files, listed.more);
        const sums = check.length > 0 ? await cluster.checksums(pod, check) : undefined;
        return { files: sums ? settle(files, manifest, sums) : files, removed, more: listed.more };
      } catch (error) {
        throw refusalOf(error);
      }
    },

    fileOut: async (id, path, onPiece) => {
      const { cluster, pod } = await reachable(id);
      let total = 0;
      try {
        await cluster.fileOut(pod, path, async (piece) => {
          total += piece.length;
          if (total > DOWNLOAD_LIMIT_BYTES) throw new TerminalRefusal(400, "The file is more than 2 GB, which is more than a download takes.");
          await onPiece(piece);
        });
      } catch (error) {
        throw refusalOf(error);
      }
    },

    archiveOut: async (id, which, onPiece, ticked = []) => {
      const { cluster, pod } = await reachable(id);
      try {
        let paths: string[] | undefined;
        if (which === "ticked") {
          paths = [...new Set(ticked.flatMap((path) => pathInside(path) ?? []))];
          if (paths.length === 0) throw new TerminalRefusal(400, "Tick a file first.");
        }
        if (which === "changed") {
          const listed = await terminals.files(id);
          paths = listed.files.filter((file) => file.mark !== "same").map((file) => file.path);
          if (paths.length === 0) throw new TerminalRefusal(409, "Nothing under /workspace is new or changed since the start.");
        }
        const out = rewriter(onPiece);
        const { said } = await cluster.archiveOut(pod, paths, out.take);
        await out.finish(said);
      } catch (error) {
        throw refusalOf(error);
      }
    },

    homeLook: async (id, paths) => ({ files: await looksOf(id, paths) }),

    home: async (id, paths, overwrite) => {
      const row = await mine(id);
      const { cluster, pod } = await reachable(id);
      const looks = await looksOf(id, paths);
      const yes = new Set(overwrite);
      const skipped: HomeResult["skipped"] = [];
      const going = new Map<string, string>();
      const said = new Map<string, Look>();
      for (const look of looks) {
        if (look.state === "not") skipped.push({ path: look.path, why: look.why ?? "It doesn't go home." });
        else if (look.state === "yours" && !yes.has(look.path)) skipped.push({ path: look.path, why: "It changed in your folder after you looked. Look again." });
        else {
          going.set(look.path, look.to as string);
          said.set(look.path, look);
        }
      }
      if (going.size === 0) return { written: [], skipped };
      const manifest = await readTerminalManifest(db, id);
      const went = new Map(manifest.map(([at, size, mtime]) => [at, { size, mtime }]));
      // Just before each file is written: what's there now must be what I said yes to.
      const again = async (at: string) => {
        const before = said.get(at);
        const home = homeOf(row.folders, at);
        if (!before || "why" in home) return "It doesn't go home.";
        const look = await lookHere(home.root, home.parts, went.get(at));
        if (look.state === "not") return look.why;
        if (look.state === "yours" && !yes.has(at)) return "It changed in your folder after you looked. Look again.";
        return undefined;
      };
      const writer = homeWriter(going, again, DOWNLOAD_LIMIT_BYTES);
      try {
        const out = await cluster.archiveOut(pod, [...going.keys()], writer.take);
        const result = await writer.finish(out.said);
        log.info(`Update originals for terminal ${id}: ${result.written.length} written, ${skipped.length + result.skipped.length} left.`);
        return { written: result.written, skipped: [...skipped, ...result.skipped] };
      } catch (error) {
        const result = await writer.abort();
        if (result.written.length === 0) throw refusalOf(error);
        return { written: result.written, skipped: [...skipped, ...result.skipped, { path: "", why: refusalOf(error).message }] };
      }
    },

    folder: async (wanted) => {
      const values = deps.values();
      if (!values["terminals.enabled"]) throw new TerminalRefusal(409, TERMINALS_OFF);
      try {
        const { path, name, files, bytes, signIns } = await readFolder(wanted, await guardedNow(values["terminals.clusters.kubeconfig"]));
        return { path, name, files, bytes, ...(signIns ? { signIns } : {}) };
      } catch (error) {
        if (error instanceof FolderRefusal) throw new TerminalRefusal(400, error.message);
        throw error;
      }
    },

    session: (id) => sessions.get(id),

    resume: async () => {
      if (closing) return;
      if (!resumed) {
        resumed = true;
        // A context switched off or on, terminals switched off or on: what's held follows the settings.
        stopHearing = deps.events.subscribe((event) => {
          if (event.type === "settings.changed") void resume().catch((error: unknown) => log.warn(`The terminals couldn't follow a change of the settings: ${safeErrorText(error)}`));
        });
      }
      if (!deps.values()["terminals.enabled"]) {
        // Switched off: nothing is held and no cluster is asked. What runs, runs on.
        for (const id of [...sessions.keys(), ...watches.keys(), ...tries.keys(), ...relays.keys()]) letGo(id);
        return;
      }
      const rows = await terminalsIn(db, ["starting", "running", "ended", "failed"]);
      await Promise.all(rows.filter((row) => !sessions.has(row.id)).map((row) => lookAgain(row.id)));
    },

    close: () => {
      closing = true;
      stopHearing();
      for (const id of [...sessions.keys(), ...watches.keys(), ...tries.keys(), ...relays.keys()]) letGo(id);
    },
  };
  return terminals;
}
