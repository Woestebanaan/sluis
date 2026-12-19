/**
 * A terminal on a cluster (PLAN.md M31, "A terminal" and "A start, in the order that held on
 * Minikube"; docs/notes/terminals.md, "The first box, on Minikube"): one Job with one pod and
 * one container on a TTY, whose first program is a few lines of `sh` of sluis's. They wait
 * until the copies are in, run the profile's setup and then its command, note how it ended, and
 * wait so the files can still be fetched. Then they end, and the cluster removes the Job with
 * all that belongs to it.
 *
 * A terminal that never comes up is ended by the cluster too, since sluis removes nothing by
 * itself (hard rule 9): the Job has a time to come up in (`startAllowance`), which sluis lifts
 * only when it tells the lines to go on (`cameUp`). Until then, an image that doesn't come, a
 * pod with no place, or a start that sluis's stop cut short all end at that time.
 *
 * What every pod is made with, whatever its profile says (CLAUDE.md, hard rule 9): no token of
 * the cluster, a user namespace of its own, no volume, and nothing of this machine mounted. Its
 * secrets are a Secret that belongs to the Job, and its network a NetworkPolicy that does.
 *
 * Whether the cluster holds a terminal to that network is tried twice over: by a small test
 * container on my click in Settings (`testNetwork`), before any terminal ran there, and from
 * each terminal once it's up (`holdsNetwork`). Both try the cluster's own API, which no network
 * of a kind allows (PLAN.md M31, "Does the cluster hold the network?").
 *
 * `terminalsOn` is all of it for one cluster, as the api's terminals part uses it. The pretend
 * cluster (pretend.ts) is the same thing without a cluster.
 */
import {
  MCP_CONFIG_PATH,
  networkAddressOf,
  NOTHING_BY_ITSELF,
  privateRanges,
  TASK_FILE_PATH,
  type ClusterLimits,
  type ClusterState,
  type NetworkAddress,
  type TerminalNetwork,
} from "@planner/core";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { ClusterError, type ClusterConnection, type ContainerStream } from "./client";
import { endedForMemoryOf, MEMORY_GUARD, SAY_ENDED_FOR_MEMORY, type EndedForMemory } from "./memory-guard";
import { COMMAND, HOLD, holdLine, isSessionName, MCP_COMMAND_PATH, mcpConfig, REFUSE, SERVE, SERVE_NAME, serverEnvironment, SESSION, type McpOpening } from "./mcp";

/** The container's name in the pod, and the label every part of a terminal carries. */
const CONTAINER = "terminal";
const LABEL = "sluis/terminal";
const MANAGED = { "app.kubernetes.io/managed-by": "sluis" };

/** Where sluis's own files are in a container, and where the copies go. */
const SLUIS_FOLDER = "/sluis";
const WORKSPACE = "/workspace";

/**
 * How every program in the container but its first is ended: asked to (TERM, and HUP for a
 * shell at a prompt, which doesn't listen to TERM), given three seconds, and then ended for
 * good. The first program is sluis's lines, which the system keeps from all three. Whatever
 * runs this ignores the first two itself, so it lives to send the last.
 */
const END_ALL = "trap '' TERM HUP; kill -TERM -1; kill -HUP -1; sleep 3; kill -KILL -1";

/**
 * sluis's lines, the container's first program. `sleep` takes a part of a second in most
 * images and whole ones in every one. The longest run ends every program but these lines, as
 * Stop does, and says so. From the setup on, the guard on its memory runs beside them.
 */
export const LINES = `
mkdir -p ${SLUIS_FOLDER} ${WORKSPACE}
began=$(date +%s)
until [ -e ${SLUIS_FOLDER}/go ]; do
  if [ $(( $(date +%s) - began )) -ge "$SLUIS_START" ]; then printf '\\n[sluis] Ended: sluis never told it to go on.\\n'; exit 1; fi
  sleep 0.2 2>/dev/null || sleep 1
done
cd ${WORKSPACE}
${MEMORY_GUARD}
if [ -n "\${SLUIS_SETUP:-}" ]; then sh -c "$SLUIS_SETUP"; code=$?; else code=0; fi
if [ "$code" -eq 0 ]; then
  : > ${SLUIS_FOLDER}/running
  if [ -n "\${SLUIS_LONGEST:-}" ]; then ( sleep "$SLUIS_LONGEST" && : > ${SLUIS_FOLDER}/too-long && { ${END_ALL}; } ) & timer=$!; fi
  sh -c "$SLUIS_COMMAND"; code=$?
  if [ -n "\${timer:-}" ]; then kill "$timer" 2>/dev/null; fi
  if [ -e ${SLUIS_FOLDER}/too-long ]; then printf '\\n[sluis] Ended: it ran as long as its pod may.\\n'; fi
else
  printf '\\n[sluis] The setup ended with an error (%s), so the program was not started.\\n' "$code"
fi
echo "$code" > ${SLUIS_FOLDER}/exit
ended=$(date +%s)
printf '\\n[sluis] Ended with code %s. The files stay until this terminal is removed.\\n' "$code"
while [ $(( $(date +%s) - ended )) -lt "$SLUIS_KEEP" ]; do sleep 2; done 2>/dev/null
`;

/** What a start asks of the cluster. The secrets' values are here and nowhere after: they go into the Secret and are dropped. */
/** A server's command as a container starts it: the program, its arguments and what it adds to the environment, secrets filled in. */
export interface McpCommand {
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
}

export interface TerminalSpec {
  /** The Job's name, and the terminal's in every label: letters, digits and dashes. */
  name: string;
  image: string;
  setup: string;
  command: string;
  /** How long an ended terminal's container stays, in seconds. */
  keepSeconds: number;
  /** The longest the command may run, in seconds. */
  longestRunSeconds?: number;
  /** The secrets I added, each under the name its program looks for. */
  secrets: Readonly<Record<string, string>>;
  /** The kind's texts for its environment. They go the secrets' way: the Job's own `env` would have the cluster fill in a `$(NAME)` in one. */
  env?: Readonly<Record<string, string>>;
  network: TerminalNetwork;
  /** The most memory it may use, in GB: at that the cluster ends the container, and its files go with it. Always said, so nothing of the namespace's counts unseen. */
  memoryGb: number;
  /** The most processors it may use. Any when not said. */
  processors?: number;
}

/**
 * What a container reserves of its machine, at most: little, since a terminal waits most of its
 * time. Said beside the limit, as the cluster otherwise reserves all of that: one that might use
 * 12 GB then filled the namespace's 8 GB of reservations by itself, and was refused (2026-12-19,
 * tried on Minikube). Never more than the limit, which the cluster refuses.
 */
const RESERVED = { memoryMb: 256, processorThousandths: 100 };
const resourcesOf = (spec: Pick<TerminalSpec, "memoryGb" | "processors">) => ({
  requests: {
    memory: `${Math.min(RESERVED.memoryMb, Math.round(spec.memoryGb * 1024))}Mi`,
    cpu: `${Math.min(RESERVED.processorThousandths, Math.round((spec.processors ?? 1) * 1000))}m`,
  },
  limits: { memory: `${spec.memoryGb}Gi`, ...(spec.processors ? { cpu: String(spec.processors) } : {}) },
});

const NAME = /^[a-z]([-a-z0-9]{0,50}[a-z0-9])?$/;

/**
 * How long a terminal has to come up, in seconds: as long as an ended one stays, and an hour at
 * least, for a big image on a slow line. The Job ends at that time unless sluis told it to go on.
 */
export const startAllowance = (spec: Pick<TerminalSpec, "keepSeconds">): number => Math.max(3600, Math.round(spec.keepSeconds));

/** The Job, made held back: nothing runs until its Secret and its NetworkPolicy are there. */
export function jobOf(spec: TerminalSpec, hasSecret: boolean): Record<string, unknown> {
  if (!NAME.test(spec.name)) throw new ClusterError("rejected", "A terminal's name on the cluster is small letters, digits and dashes.");
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name: spec.name, labels: { ...MANAGED, [LABEL]: spec.name } },
    spec: {
      suspend: true,
      backoffLimit: 0,
      // The lines keep an ended terminal; this is only how soon after them the cluster tidies up.
      ttlSecondsAfterFinished: 60,
      // One that never comes up ends here: sluis lifts this when it tells the lines to go on (`cameUp`).
      activeDeadlineSeconds: startAllowance(spec),
      template: {
        metadata: { labels: { ...MANAGED, [LABEL]: spec.name } },
        spec: {
          restartPolicy: "Never",
          hostUsers: false,
          automountServiceAccountToken: false,
          enableServiceLinks: false,
          terminationGracePeriodSeconds: 3,
          containers: [
            {
              name: CONTAINER,
              image: spec.image,
              command: ["sh", "-c", LINES],
              tty: true,
              stdin: true,
              env: [
                { name: "SLUIS_SETUP", value: spec.setup },
                { name: "SLUIS_COMMAND", value: spec.command },
                { name: "SLUIS_KEEP", value: String(Math.max(0, Math.round(spec.keepSeconds))) },
                { name: "SLUIS_START", value: String(startAllowance(spec)) },
                ...(spec.longestRunSeconds ? [{ name: "SLUIS_LONGEST", value: String(Math.round(spec.longestRunSeconds)) }] : []),
                { name: "TERM", value: "xterm-256color" },
              ],
              ...(hasSecret ? { envFrom: [{ secretRef: { name: spec.name } }] } : {}),
              resources: resourcesOf(spec),
            },
          ],
        },
      },
    },
  };
}

/**
 * The test's image: small, with a shell and `nc` to try the network with. Like a kind's image it
 * runs on the cluster and isn't part of sluis (CLAUDE.md, rule 5, is about what sluis ships).
 */
export const NETWORK_TEST_IMAGE = "docker.io/library/busybox:1.37.0";
const NETWORK_TEST = "network-test";
const NETWORK_TEST_LABEL = "sluis/network-test";
/** How long the test may take, its image's download included. */
const NETWORK_TEST_SECONDS = 120;

/**
 * The test's Job: one container that tries the cluster's API and says whether it got through. It
 * has no NetworkPolicy of its own and no terminal's label, so the namespace's own, which lets
 * nothing through by itself, is all that holds it: what a terminal with nothing listed has. No token, no secret, no
 * file of mine, and a user namespace of its own, as every pod there.
 */
export function networkTestJobOf(name: string): Record<string, unknown> {
  const labels = { ...MANAGED, [NETWORK_TEST_LABEL]: name };
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name, labels },
    spec: {
      backoffLimit: 0,
      ttlSecondsAfterFinished: 60,
      activeDeadlineSeconds: NETWORK_TEST_SECONDS,
      template: {
        metadata: { labels },
        spec: {
          restartPolicy: "Never",
          hostUsers: false,
          automountServiceAccountToken: false,
          enableServiceLinks: false,
          terminationGracePeriodSeconds: 1,
          containers: [
            {
              name: NETWORK_TEST,
              image: NETWORK_TEST_IMAGE,
              command: ["sh", "-c", TRY_NETWORK],
              resources: { requests: { cpu: "10m", memory: "16Mi" }, limits: { memory: "32Mi" } },
            },
          ],
        },
      },
    },
  };
}

/** What makes the cluster take a thing along when it takes the Job. */
const ownedBy = (name: string, uid: string) => [{ apiVersion: "batch/v1", kind: "Job", name, uid, controller: false, blockOwnerDeletion: false }];

/** What I put in the terminal's environment, its secrets and its texts. */
const environmentOf = (spec: TerminalSpec): Record<string, string> => ({ ...spec.env, ...spec.secrets });

/** The terminal's environment, as a Secret that belongs to its Job. */
export function secretOf(spec: TerminalSpec, jobUid: string): Record<string, unknown> {
  return {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: spec.name, labels: { ...MANAGED, [LABEL]: spec.name }, ownerReferences: ownedBy(spec.name, jobUid) },
    type: "Opaque",
    stringData: environmentOf(spec),
  };
}

/**
 * The terminal's network, as a NetworkPolicy that belongs to its Job: nothing in, and out only
 * what the profile says, with the cluster's name server unless it says nothing at all. The name
 * server is whatever answers on port 53 in `kube-system`, and no other port 53.
 */
export function networkPolicyOf(spec: TerminalSpec, jobUid: string): Record<string, unknown> {
  return policyOf(spec.name, { job: spec.name, uid: jobUid }, ["Ingress", "Egress"], egressOf(spec.network));
}

/** What a network lets out: the cluster's name server unless it's nothing at all, then every address but the private ranges, or those listed. */
function egressOf(network: TerminalNetwork): Record<string, unknown>[] {
  const names = {
    to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } } }],
    ports: [
      { protocol: "UDP", port: 53 },
      { protocol: "TCP", port: 53 },
    ],
  };
  if (network.kind === "none") return [];
  if (network.kind === "internet") return [names, { to: [{ ipBlock: { cidr: "0.0.0.0/0", except: [...privateRanges()] } }] }];
  return [names, ...addressesEgressOf(network.to)];
}

const addressesEgressOf = (to: readonly NetworkAddress[]) => to.map((address) => ({ to: [{ ipBlock: { cidr: address.cidr } }], ...(address.port ? { ports: [{ protocol: "TCP", port: address.port }] } : {}) }));

/** A NetworkPolicy of a terminal's Job, for its pods: those that carry its label with the Job's name. It goes with the Job. */
function policyOf(name: string, of: { job: string; uid: string }, policyTypes: string[], egress: Record<string, unknown>[]): Record<string, unknown> {
  return {
    apiVersion: "networking.k8s.io/v1",
    kind: "NetworkPolicy",
    metadata: { name, labels: { ...MANAGED, [LABEL]: of.job }, ownerReferences: ownedBy(of.job, of.uid) },
    spec: { podSelector: { matchLabels: { [LABEL]: of.job } }, policyTypes, egress },
  };
}

/**
 * What a terminal reaches besides its first NetworkPolicy: the addresses its network's names had
 * when the container looked them up, as a second NetworkPolicy of its Job's. NetworkPolicies add
 * up, and the namespace's file lets sluis make one but change none; it goes with the Job.
 */
function namesPolicyOf(name: string, jobUid: string, to: readonly NetworkAddress[]): Record<string, unknown> {
  return policyOf(`${name}-names`, { job: name, uid: jobUid }, ["Egress"], addressesEgressOf(to));
}

/**
 * Looks names up in the container, as its programs would: `getent`, which asks the cluster's name
 * server through the container's own resolver, or `nslookup` where that's all the image has. A
 * line `name address` for each IPv4 address; `no-lookup` when the image has neither.
 */
const LOOK_UP = `if command -v getent >/dev/null 2>&1; then
  for n in "$@"; do getent ahostsv4 "$n" | while read -r a rest; do echo "$n $a"; done; done
elif command -v nslookup >/dev/null 2>&1; then
  for n in "$@"; do nslookup "$n" 2>/dev/null | awk -v n="$n" '/^Name:/ { f = 1; next } f && /^Address/ { for (i = 2; i <= NF; i++) print n, $i }'; done
else echo no-lookup; fi`;

const q = encodeURIComponent;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const jobs = (namespace: string) => `/apis/batch/v1/namespaces/${q(namespace)}/jobs`;
const pods = (namespace: string) => `/api/v1/namespaces/${q(namespace)}/pods`;
const policies = (namespace: string) => `/apis/networking.k8s.io/v1/namespaces/${q(namespace)}/networkpolicies`;

const anything = z.looseObject({});
const made = z.looseObject({ metadata: z.looseObject({ uid: z.string().min(1) }) });

const containerState = z.looseObject({
  waiting: z.looseObject({ reason: z.string().optional(), message: z.string().optional() }).optional(),
  running: z.looseObject({ startedAt: z.string().optional() }).optional(),
  terminated: z.looseObject({ exitCode: z.number().optional(), reason: z.string().optional(), message: z.string().optional(), finishedAt: z.string().nullish() }).optional(),
});
const podSchema = z.looseObject({
  metadata: z.looseObject({ name: z.string(), deletionTimestamp: z.string().optional() }),
  spec: z.looseObject({ containers: z.array(z.looseObject({ name: z.string(), resources: z.looseObject({ limits: z.looseObject({ memory: z.string().optional() }).optional() }).optional() })).optional() }).optional(),
  status: z
    .looseObject({
      phase: z.string().optional(),
      reason: z.string().optional(),
      message: z.string().optional(),
      conditions: z.array(z.looseObject({ type: z.string(), status: z.string(), reason: z.string().optional(), message: z.string().optional() })).optional(),
      containerStatuses: z.array(z.looseObject({ name: z.string(), state: containerState.optional() })).optional(),
    })
    .optional(),
});
const podList = z.looseObject({ items: z.array(podSchema) });
const amounts = z.record(z.string(), z.string()).optional();
const quotaList = z.looseObject({ items: z.array(z.looseObject({ spec: z.looseObject({ hard: amounts }).optional() })) });
const nodeList = z.looseObject({ items: z.array(z.looseObject({ status: z.looseObject({ allocatable: amounts }).optional() })) });
const jobSchema = z.looseObject({
  metadata: z.looseObject({ name: z.string() }),
  status: z.looseObject({ conditions: z.array(z.looseObject({ type: z.string(), status: z.string(), reason: z.string().optional(), message: z.string().optional() })).optional() }).optional(),
});
const jobList = z.looseObject({ items: z.array(jobSchema) });
const eventList = z.looseObject({ items: z.array(z.looseObject({ type: z.string().optional(), reason: z.string().optional(), message: z.string().optional(), lastTimestamp: z.string().nullish() })) });

/**
 * Where a terminal is on its cluster:
 * - "waiting": the cluster has no place for its pod yet, or made none
 * - "fetching": the pod is placed, and its image is fetched and started
 * - "stuck": it can't come up as it is: an image that isn't found, a pod that was refused
 * - "up": its container runs, sluis's lines in it
 * - "over": its container ended, so its files are gone
 * - "gone": the cluster no longer has it
 */
type PodStage = "waiting" | "fetching" | "stuck" | "up" | "over" | "gone";
export interface PodLook {
  stage: PodStage;
  /** The pod's name, once there is one. */
  pod?: string;
  /** The cluster's own words for a wait or a refusal. */
  said?: string;
  /** Why the cluster ended it, when it did so by itself: its memory, or its machine's. A sentence for me. */
  why?: string;
}

/** A size as the cluster writes it, as I read it: "4Gi" is "4 GB", and "12544Mi", as it adds them up, "12.3 GB". Any other form stays as it is. */
const sizeWords = (size: string): string =>
  size.replace(/^([\d.]+)Gi$/, "$1 GB").replace(/^(\d+)Mi$/, (_, mb: string) => (Number(mb) < 1024 ? `${mb} MB` : `${Math.round(Number(mb) / 102.4) / 10} GB`));

/** What's said of a terminal the cluster ended for its memory. `limit` is the most it might use, as the cluster writes it. */
export const outOfMemoryWords = (limit: string | undefined): string =>
  `It ran out of memory, and the cluster ended it.${limit ? ` It may use ${sizeWords(limit)}: give its pod more under Memory` : " Give its pod more under Memory"}, in Settings, under Terminals.`;

/** Why the cluster ended a pod by itself: the kernel's end at its limit, or its machine short of room. Nothing for an end that's the program's, mine or the hours'. */
function endedBecause(pod: z.infer<typeof podSchema>): string | undefined {
  const state = pod.status?.containerStatuses?.find((container) => container.name === CONTAINER)?.state;
  if (state?.terminated?.reason === "OOMKilled") return outOfMemoryWords(pod.spec?.containers?.find((container) => container.name === CONTAINER)?.resources?.limits?.memory);
  if (pod.status?.reason === "Evicted") return `The cluster ended it, since its machine ran short${pod.status.message ? `: ${cut(pod.status.message)}` : "."}`;
  return undefined;
}

const UNITS: Readonly<Record<string, number>> = { m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50 };
/** A quantity as Kubernetes writes one, "24Gi", "6026728Ki", "2500m" or "4", as a number. Nothing for any other form, and for none at all. */
function quantity(text: string | undefined): number | undefined {
  const [, number = "", unit = ""] = /^(\d+(?:\.\d+)?)([a-zA-Z]{0,2})$/.exec(text ?? "") ?? [];
  const times = unit === "" ? 1 : UNITS[unit];
  const value = Number(number) * (times ?? 0);
  return number !== "" && value > 0 ? value : undefined;
}
const least = (values: readonly (number | undefined)[]): number | undefined => values.reduce<number | undefined>((low, value) => (value === undefined ? low : Math.min(low ?? value, value)), undefined);
const largest = (values: readonly (number | undefined)[]): number | undefined => values.reduce<number | undefined>((high, value) => (value === undefined ? high : Math.max(high ?? value, value)), undefined);

const QUOTA = /exceeded quota: ([^,\s]+), requested: (\S+), used: (\S+), limited: (\S+)/;
/** A quota's refusal in plain words, with what to do about it: it counts what each terminal may use. The cluster's own words when they aren't a quota's. */
function roomWords(message: string, namespace: string): string {
  const [, quota, ...lists] = QUOTA.exec(message) ?? [];
  if (!quota) return message;
  const [asked = {}, used = {}, all = {}] = lists.map((list) => Object.fromEntries(list.split(",").filter(Boolean).map((one) => one.split("=") as [string, string])));
  const what = Object.keys(asked)[0] ?? "";
  const of = ({ "limits.memory": " of memory", "requests.memory": " of reserved memory", "requests.cpu": " reserved processors" } as Record<string, string>)[what];
  const taken =
    what === "pods"
      ? `it has ${used[what]} terminals, the most its quota allows`
      : `its terminals may have ${sizeWords(all[what] ?? "")}${of ?? ` of ${what}`} together, ${sizeWords(used[what] ?? "")} is given out, and this one asks for ${sizeWords(asked[what] ?? "")}`;
  return `The namespace ${namespace} has no room for it: ${taken}. Remove a terminal you're done with, give its pod less, or raise the quota: kubectl -n ${namespace} edit resourcequota ${quota}`;
}

/** How far sluis's lines are in a container that's up. */
export interface Progress {
  /** The setup is done and the command was started. */
  running: boolean;
  /** The command's exit code, or the setup's when that failed: it ended, and the lines wait. */
  exit?: number;
  /** It was ended for running as long as its kind may. */
  tooLong: boolean;
  /** What the guard on its memory ended last, when it did (memory-guard.ts). */
  endedForMemory?: EndedForMemory;
}

interface RunOptions {
  /** What the program reads. Sent a piece at a time, each when the one before is on its way. */
  input?: AsyncIterable<Buffer> | Buffer | string;
  /** Takes the program's output as it comes, in place of collecting it. The stream is held back while a piece is taken. */
  onOutput?: (data: Buffer) => void | Promise<void>;
  /** Collected output beyond this ends the program with an error. */
  maxOutput?: number;
}
interface RunResult {
  /** The program's exit code, when the cluster said it. */
  code?: number;
  /** The collected output, when nothing took it as it came. */
  out: Buffer;
  /** What it wrote as errors, at most its first few thousand bytes. */
  errors: string;
}

/** A file under a terminal's /workspace, as its container's `stat` says it: the container's word, checked for shape only. */
export interface WorkspaceFile {
  /** Its path under /workspace, with `/` between its parts. */
  path: string;
  size: number;
  /** When it last changed, in seconds since 1970. */
  mtime: number;
}

/** The files under /workspace, outside every `.git`. */
interface WorkspaceList {
  files: WorkspaceFile[];
  /** Whether there were more than a list holds. */
  more: boolean;
  /** Said when the image lacks a program the list needs. */
  cant?: string;
}

/** The most files a list holds. */
const MOST_LISTED = 50_000;

/** A watch on a terminal's progress: `ended` resolves when the watch is over, whatever ended it. */
export interface ProgressWatch {
  ended: Promise<void>;
  stop(): void;
}

/** sluis's hold on a container's side of its MCP servers (mcp.ts). */
export interface McpHold {
  /** Settles once the container's side is there: nothing then, or why it can't be, in words. */
  ready: Promise<string | undefined>;
  /** Resolves when the hold is over, whatever ended it. */
  ended: Promise<void>;
  stop(): void;
}

/** Everything sluis does with one cluster's terminals. */
export interface TerminalCluster {
  /** Whether the cluster answers, and whether the context's namespace was made ready: the file's NetworkPolicy is what tells. */
  look(): Promise<{ state: ClusterState; said?: string }>;
  /**
   * The most one terminal can use there (2026-12-19): by the namespace's quotas, and by the
   * cluster's largest machine. Never throws: what the sign-in may not read is left out. sluis's
   * own account may read the quota, and no machine, which is outside its namespace.
   */
  limits(): Promise<ClusterLimits>;
  /**
   * Starts a terminal: the Job held back, its Secret and its NetworkPolicy as belonging to it,
   * and then the Job let go. If a step fails the Job is removed again, and what belongs to it
   * goes along.
   */
  start(spec: TerminalSpec): Promise<void>;
  /** Looks at a terminal's Job and pod. */
  lookAt(name: string): Promise<PodLook>;
  /** The terminals the cluster has in the context's namespace, by name: for telling which of mine are gone. */
  there(): Promise<string[]>;
  /** The stream to a terminal's TTY. What it wrote before isn't sent again: see `writtenBefore`. */
  attach(pod: string): ContainerStream;
  /** What a terminal wrote so far, as the cluster's own machine kept it: its last bytes, from a line's start, with a line's end as a line feed alone. */
  writtenBefore(pod: string, bytes: number): Promise<string>;
  /** Writes the task's file into the container, where its programs find it (core's TASK_FILE_PATH). */
  writeTask(pod: string, text: string): Promise<void>;
  /** Writes a kind's config file at its path, `~/` being the container's home, with the folders it's in. */
  writeConfigFile(pod: string, path: string, text: string): Promise<void>;
  /** Writes /sluis/mcp.json, which names the MCP servers sluis passes through (none, when none is on), and /sluis/mcp, which a program runs to reach one. */
  writeMcp(pod: string, servers: readonly string[]): Promise<void>;
  /** Holds the container's side of its MCP servers, saying each session a program opens, until it's stopped or the container is gone. */
  holdMcp(pod: string, onOpening: (opening: McpOpening) => void): McpHold;
  /** The stream of one session a program opened: what it writes comes out, and what's written in is its answer. */
  mcpSession(pod: string, session: string): ContainerStream;
  /** Tells a program why the session it opened isn't taken: the command says so and ends. */
  refuseMcp(pod: string, session: string, words: string): Promise<void>;
  /**
   * Starts a server I added in the container by its command (PLAN.md M32, "In a terminal"): the
   * stream is its input and output, a message a line. Its environment goes in first, on the
   * input, and into its own process alone (mcp.ts' SERVE). Throws on a variable it can't take.
   */
  mcpServe(pod: string, server: McpCommand): ContainerStream;
  /** Unpacks an archive into the container's /workspace with its own tar, as the archive comes. */
  copyIn(pod: string, archive: AsyncIterable<Buffer>): Promise<void>;
  /** The files under /workspace, outside every `.git`, with their sizes and times, as the container's find and stat say them. */
  listFiles(pod: string): Promise<WorkspaceList>;
  /** Each file's SHA-256, by its path under /workspace. Nothing when the image has no sha256sum. */
  checksums(pod: string, paths: readonly string[]): Promise<Map<string, string> | undefined>;
  /**
   * Passes on, piece by piece, what the container's tar writes of /workspace whole, or of the
   * paths given. A piece is taken before the next is read. What tar said, when it ended with a
   * complaint: a file gone since the list, say, which the archive is then without.
   */
  archiveOut(pod: string, paths: readonly string[] | undefined, onPiece: (piece: Buffer) => Promise<void>): Promise<{ said?: string }>;
  /** Passes on one file's bytes, piece by piece, as the container's cat reads them. */
  fileOut(pod: string, path: string, onPiece: (piece: Buffer) => Promise<void>): Promise<void>;
  /** Lifts the time a terminal had to come up (`startAllowance`), by its Job's name: right before `go`, so the cluster doesn't end it at that time while it runs. */
  cameUp(name: string): Promise<void>;
  /** Tells sluis's lines that the copies are in, so the setup and the command start. */
  go(pod: string): Promise<void>;
  /** How far the lines are, asked once. */
  progress(pod: string): Promise<Progress>;
  /** Says so when the command starts and when it ends, without asking again and again. A watch that ends without having said the end is to be started again. */
  watch(pod: string, onProgress: (progress: Progress) => void): ProgressWatch;
  /** Stop: ends every program in the container but sluis's lines, which note how it ended and wait. */
  stop(pod: string): Promise<void>;
  /** Removes a terminal: its Job, and with it its pod, its Secret and its NetworkPolicy. One that's gone already is removed. */
  remove(name: string): Promise<void>;
  /**
   * Whether the cluster holds a terminal to its network: tries, from the container, the
   * cluster's own API, which no terminal's network lets it reach. False when the connection
   * opened; nothing when the image has no program to try with.
   */
  holdsNetwork(pod: string): Promise<boolean | undefined>;
  /**
   * Whether the cluster holds a terminal to its network, before any terminal ran there (PLAN.md
   * M31, "Does the cluster hold the network?"): a small container under the namespace's own
   * network, which lets nothing through, tries the cluster's API and ends, and its Job is
   * removed. True when it couldn't reach it. Throws a ClusterError when it couldn't tell.
   */
  testNetwork(options?: { everyMs?: number; withinMs?: number }): Promise<boolean>;
  /**
   * Looks names up inside the container, by its own resolver and so the cluster's name server
   * (2026-12-18: "the network settings should be from the perspective of the terminal"): each
   * name's IPv4 addresses, and none for one that isn't found. Throws when the image can't look up.
   */
  lookUp(pod: string, names: readonly string[]): Promise<Map<string, string[]>>;
  /** Lets a terminal reach these addresses too: a second NetworkPolicy of its Job's (`namesPolicyOf`). */
  allow(name: string, to: readonly NetworkAddress[]): Promise<void>;
}

const STUCK = new Set(["ErrImagePull", "ImagePullBackOff", "InvalidImageName", "ErrImageNeverPull", "CreateContainerConfigError", "CreateContainerError", "RunContainerError"]);
const cut = (text: string | undefined) => (text ? text.slice(0, 600) : undefined);

/** One look at how far the lines are: the exit code's line, then a word for each file that's there. */
/**
 * Writes a config file from what comes in: its path is the script's first word, so nothing of it
 * is read as a command. `~/` is the home of the container's user, and the folders it's in are made.
 */
const WRITE_CONFIG_FILE = `p="$0"; case "$p" in "~/"*) p="\${HOME:-/root}/\${p#??}";; esac; d="\${p%/*}"; { [ -z "$d" ] || mkdir -p "$d"; } && cat > "$p"`;

const PROGRESS = `cat ${SLUIS_FOLDER}/exit 2>/dev/null || echo; [ -e ${SLUIS_FOLDER}/running ] && echo running; [ -e ${SLUIS_FOLDER}/too-long ] && echo too-long
${SAY_ENDED_FOR_MEMORY}`;
/** The same, said when it changes: it ignores Stop's first two signals, so it mostly lives to say the end. */
const WATCH = `trap '' TERM HUP
until [ -e ${SLUIS_FOLDER}/running ] || [ -e ${SLUIS_FOLDER}/exit ]; do sleep 1; done
if [ -e ${SLUIS_FOLDER}/running ]; then echo running; fi
until [ -e ${SLUIS_FOLDER}/exit ]; do
sleep 1
${SAY_ENDED_FOR_MEMORY}
done
if [ -e ${SLUIS_FOLDER}/too-long ]; then echo too-long; fi
echo "exit $(cat ${SLUIS_FOLDER}/exit)"`;
/**
 * A connection to the cluster's own API from inside the container, with whichever of bash, nc,
 * wget and curl the image has, three seconds at most. Every pod is told that address.
 */
const TRY_NETWORK = `h="$KUBERNETES_SERVICE_HOST"; p="\${KUBERNETES_SERVICE_PORT:-443}"
[ -n "$h" ] || { echo unknown; exit 0; }
if command -v bash >/dev/null 2>&1 && command -v timeout >/dev/null 2>&1; then
  if timeout 3 bash -c "exec 3<>/dev/tcp/$h/$p" 2>/dev/null; then echo open; else echo closed; fi
elif command -v nc >/dev/null 2>&1; then
  if nc -z -w 3 "$h" "$p" 2>/dev/null; then echo open; else echo closed; fi
elif command -v curl >/dev/null 2>&1; then
  curl -k -s -o /dev/null -m 3 "https://$h:$p/" 2>/dev/null; code=$?
  if [ "$code" -eq 0 ] || [ "$code" -eq 22 ] || [ "$code" -eq 35 ] || [ "$code" -eq 60 ]; then echo open; else echo closed; fi
elif command -v wget >/dev/null 2>&1; then
  out=$(wget -T 3 -t 1 -q -O /dev/null --no-check-certificate "https://$h:$p/" 2>&1); code=$?
  if [ "$code" -eq 0 ] || echo "$out" | grep -qiE "40[0-9]|unauthorized|forbidden|server returned"; then echo open; else echo closed; fi
else
  echo unknown
fi`;

/** The files under /workspace, outside every `.git`, a line each: size, time, path. Says which program the image lacks, if one. */
const LIST_FILES = `for p in find stat head; do command -v $p >/dev/null 2>&1 || { echo "no-$p"; exit 0; }; done
cd ${WORKSPACE} 2>/dev/null || exit 3
find . -name .git -prune -o -type f -exec stat -c '%s %Y %n' {} + | head -n ${MOST_LISTED + 1}`;
/** The SHA-256 of each file named on its input, the names apart by a zero byte. */
const SUMS = `command -v sha256sum >/dev/null 2>&1 && command -v xargs >/dev/null 2>&1 || { echo no-sum; exit 0; }
cd ${WORKSPACE} && xargs -0 sha256sum`;

/** How many of the log's last lines are asked for when a screen is drawn again, and the most sluis reads of them before it gives up. */
const WRITTEN_BEFORE_LINES = 10_000;
const WRITTEN_BEFORE_MOST_BYTES = 64 * 1024 * 1024;

const exitOf = (text: string): number | undefined => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : undefined);

/** Everything sluis does with the terminals of one cluster, over a connection to it (client.ts). */
export function terminalsOn(cluster: ClusterConnection): TerminalCluster {
  /** Runs a program in a terminal's container, beside whatever runs there, and waits for its end. */
  const run = async (pod: string, command: readonly string[], options: RunOptions = {}): Promise<RunResult> => {
    const namespace = await cluster.namespace();
    const query = command.map((part) => `command=${q(part)}`).join("&");
    const stream = cluster.stream(`${pods(namespace)}/${q(pod)}/exec?container=${CONTAINER}&${query}&stdout=true&stderr=true${options.input === undefined ? "" : "&stdin=true"}`);
    return collect(stream, options);
  };

  const remove = async (name: string): Promise<void> => {
    try {
      await cluster.call("DELETE", `${jobs(await cluster.namespace())}/${q(name)}?propagationPolicy=Background`, anything);
    } catch (error) {
      if (!(error instanceof ClusterError && error.problem === "missing")) throw error;
    }
  };

  /** The last warning the cluster gave about a Job that has no pod. Nothing when it may not be read: the namespace's file allows it. */
  const whyNoPod = async (namespace: string, name: string): Promise<string | undefined> => {
    try {
      const events = await cluster.call("GET", `/api/v1/namespaces/${q(namespace)}/events?fieldSelector=${q(`involvedObject.kind=Job,involvedObject.name=${name}`)}`, eventList);
      const warnings = events.items.filter((event) => event.type === "Warning" && event.message);
      warnings.sort((a, b) => (a.lastTimestamp ?? "").localeCompare(b.lastTimestamp ?? ""));
      const last = warnings.at(-1)?.message;
      return cut(last && roomWords(last, namespace));
    } catch {
      return undefined;
    }
  };

  const progress = async (pod: string): Promise<Progress> => {
    const [first = "", ...words] = (await run(pod, ["sh", "-c", PROGRESS], { maxOutput: 4096 })).out.toString("utf8").split("\n");
    const exit = exitOf(first);
    const ended = endedForMemoryOf(words.find((word) => word.startsWith("memory "))?.slice(7) ?? "");
    return { running: words.includes("running"), tooLong: words.includes("too-long"), ...(exit !== undefined ? { exit } : {}), ...(ended ? { endedForMemory: ended } : {}) };
  };

  return {
    look: async () => {
      try {
        await cluster.call("GET", `${policies(await cluster.namespace())}/${NOTHING_BY_ITSELF}`, anything, { timeoutMs: 6000 });
        return { state: "ready" };
      } catch (error) {
        if (!(error instanceof ClusterError)) throw error;
        if (error.problem === "missing") return { state: "notReady" };
        return { state: error.problem === "refused" ? "refused" : "silent", said: error.message };
      }
    },

    limits: async () => {
      const namespace = await cluster.namespace();
      const unread = () => ({ items: [] });
      const [quotas, nodes] = await Promise.all([
        cluster.call("GET", `/api/v1/namespaces/${q(namespace)}/resourcequotas`, quotaList, { timeoutMs: 6000 }).catch(unread),
        cluster.call("GET", "/api/v1/nodes?limit=200", nodeList, { timeoutMs: 6000 }).catch(unread),
      ]);
      const hard = quotas.items.map((one) => one.spec?.hard);
      const machines = nodes.items.map((one) => one.status?.allocatable);
      const memory = least([...hard.map((one) => quantity(one?.["limits.memory"])), largest(machines.map((one) => quantity(one?.memory)))]);
      const processors = least([...hard.map((one) => quantity(one?.["limits.cpu"])), largest(machines.map((one) => quantity(one?.cpu)))]);
      return { ...(memory ? { memoryGb: Math.round((memory / 2 ** 30) * 10) / 10 } : {}), ...(processors ? { processors } : {}) };
    },

    start: async (spec) => {
      const namespace = await cluster.namespace();
      const hasSecret = Object.keys(environmentOf(spec)).length > 0;
      const job = await cluster.call("POST", jobs(namespace), made, { body: jobOf(spec, hasSecret) });
      try {
        if (hasSecret) await cluster.call("POST", `/api/v1/namespaces/${q(namespace)}/secrets`, anything, { body: secretOf(spec, job.metadata.uid) });
        await cluster.call("POST", policies(namespace), anything, { body: networkPolicyOf(spec, job.metadata.uid) });
        await cluster.call("PATCH", `${jobs(namespace)}/${q(spec.name)}`, anything, { body: { spec: { suspend: false } }, contentType: "application/merge-patch+json" });
      } catch (error) {
        await remove(spec.name).catch(() => undefined);
        throw error;
      }
    },

    lookAt: async (name) => {
      const namespace = await cluster.namespace();
      const list = await cluster.call("GET", `${pods(namespace)}?labelSelector=${q(`job-name=${name}`)}`, podList);
      const pod = list.items[0];
      if (!pod) {
        let job: z.infer<typeof jobSchema>;
        try {
          job = await cluster.call("GET", `${jobs(namespace)}/${q(name)}`, jobSchema);
        } catch (error) {
          if (error instanceof ClusterError && error.problem === "missing") return { stage: "gone" };
          throw error;
        }
        const ended = job.status?.conditions?.find((condition) => (condition.type === "Failed" || condition.type === "Complete") && condition.status === "True");
        if (ended) return { stage: "over", ...(cut(ended.message) ? { said: cut(ended.message) } : {}) };
        // A pod the namespace's rule or its quota refused is in the Job's events and nowhere else.
        const said = await whyNoPod(namespace, name);
        return said ? { stage: "stuck", said } : { stage: "waiting" };
      }

      const state = pod.status?.containerStatuses?.find((container) => container.name === CONTAINER)?.state;
      const named = { pod: pod.metadata.name };
      if (state?.running && !pod.metadata.deletionTimestamp) return { stage: "up", ...named };
      if (state?.terminated || pod.status?.phase === "Succeeded" || pod.status?.phase === "Failed" || pod.metadata.deletionTimestamp) {
        const said = cut(state?.terminated?.message ?? pod.status?.message) ?? (state?.terminated?.reason && state.terminated.reason !== "Completed" ? state.terminated.reason : undefined);
        const why = endedBecause(pod);
        return { stage: "over", ...named, ...(said ? { said } : {}), ...(why ? { why } : {}) };
      }
      if (state?.waiting?.reason && STUCK.has(state.waiting.reason)) return { stage: "stuck", ...named, said: cut(state.waiting.message) ?? state.waiting.reason };
      const unplaced = pod.status?.conditions?.find((condition) => condition.type === "PodScheduled" && condition.status === "False");
      if (unplaced) return { stage: "waiting", ...named, ...(cut(unplaced.message) ? { said: cut(unplaced.message) } : {}) };
      return { stage: state?.waiting ? "fetching" : "waiting", ...named };
    },

    there: async () => {
      const list = await cluster.call("GET", `${jobs(await cluster.namespace())}?labelSelector=${q("app.kubernetes.io/managed-by=sluis")}`, jobList);
      return list.items.map((job) => job.metadata.name);
    },

    attach: (pod) => deferred(cluster.namespace().then((namespace) => cluster.stream(`${pods(namespace)}/${q(pod)}/attach?container=${CONTAINER}&stdin=true&stdout=true&tty=true`))),

    // The log's newest part: `tailLines` picks its last lines on the cluster's side (`limitBytes` would be its first bytes), and of those the last `bytes` are kept.
    writtenBefore: async (pod, bytes) => cluster.text(`${pods(await cluster.namespace())}/${q(pod)}/log?container=${CONTAINER}&tailLines=${WRITTEN_BEFORE_LINES}`, { keepLast: bytes, maxBytes: WRITTEN_BEFORE_MOST_BYTES, timeoutMs: 30_000 }),

    writeTask: async (pod, text) => {
      // The path is the script's own first word, so nothing of it is read as a command.
      const wrote = await run(pod, ["sh", "-c", 'cat > "$0"', TASK_FILE_PATH], { input: text });
      if (wrote.code !== 0) throw new ClusterError("failed", `The task's file couldn't be written into the container${wrote.errors ? `: ${wrote.errors.trim().slice(0, 300)}` : "."}`);
    },

    writeConfigFile: async (pod, path, text) => {
      const wrote = await run(pod, ["sh", "-c", WRITE_CONFIG_FILE, path], { input: text });
      if (wrote.code !== 0) throw new ClusterError("failed", `sluis couldn't write ${path} into the container${wrote.errors ? `: ${wrote.errors.trim().slice(0, 300)}` : "."}`);
    },

    copyIn: async (pod, archive) => {
      const went = await run(pod, ["tar", "-x", "-f", "-", "-C", WORKSPACE], { input: archive });
      if (went.code !== 0) throw new ClusterError("failed", `The copies couldn't be unpacked in the container${went.errors ? `: ${went.errors.trim().slice(0, 300)}` : "."} Its image needs tar.`);
    },

    listFiles: async (pod) => {
      const listed = await run(pod, ["sh", "-c", LIST_FILES], { maxOutput: 16 * 1024 * 1024 });
      const text = listed.out.toString("utf8");
      const missing = /^no-(\w+)$/m.exec(text);
      if (missing) return { files: [], more: false, cant: `Its image has no ${missing[1]}, which the list of its files needs.` };
      if (listed.code === 3) return { files: [], more: false, cant: "Its container has no /workspace." };
      const files: WorkspaceFile[] = [];
      for (const line of text.split("\n")) {
        const found = /^(\d{1,15}) (\d{1,12}) \.\/(.+)$/.exec(line);
        if (found?.[3] && files.length < MOST_LISTED) files.push({ path: found[3], size: Number(found[1]), mtime: Number(found[2]) });
      }
      files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { files, more: text.split("\n").filter(Boolean).length > MOST_LISTED };
    },

    checksums: async (pod, paths) => {
      if (paths.length === 0) return new Map();
      const summed = await run(pod, ["sh", "-c", SUMS], { input: paths.map((path) => `./${path}\0`).join(""), maxOutput: 32 * 1024 * 1024 });
      const text = summed.out.toString("utf8");
      if (/^no-sum$/m.test(text)) return undefined;
      const sums = new Map<string, string>();
      for (const line of text.split("\n")) {
        const found = /^([0-9a-f]{64}) [ *]\.\/(.+)$/.exec(line);
        if (found?.[1] && found[2]) sums.set(found[2], found[1]);
      }
      return sums;
    },

    archiveOut: async (pod, paths, onPiece) => {
      // Each name begins with ./, so none is read as one of tar's options.
      const written = await run(pod, ["sh", "-c", `cd ${WORKSPACE} && ${paths ? "tar -c -f - -T -" : "tar -c -f - ."}`], {
        ...(paths ? { input: paths.map((path) => `./${path}\n`).join("") } : {}),
        onOutput: onPiece,
      });
      return written.code !== 0 && written.code !== undefined ? { said: written.errors.trim().slice(0, 2000) || `tar ended with ${written.code}.` } : {};
    },

    fileOut: async (pod, path, onPiece) => {
      // The path is the script's own first word, so nothing of it is read as a command.
      const read = await run(pod, ["sh", "-c", `cd ${WORKSPACE} && exec cat -- "./$0"`, path], { onOutput: onPiece });
      if (read.code !== 0 && read.code !== undefined) throw new ClusterError("missing", `The container couldn't read ${path}${read.errors ? `: ${read.errors.trim().slice(0, 300)}` : "."}`);
    },

    writeMcp: async (pod, servers) => {
      // Each path is the script's own first word, so nothing of it is read as a command.
      const config = await run(pod, ["sh", "-c", 'cat > "$0.new" && mv -f "$0.new" "$0"', MCP_CONFIG_PATH], { input: mcpConfig(servers) });
      if (config.code !== 0) throw new ClusterError("failed", `${MCP_CONFIG_PATH} couldn't be written into the container${config.errors ? `: ${config.errors.trim().slice(0, 300)}` : "."}`);
      if (servers.length === 0) return;
      const command = await run(pod, ["sh", "-c", 'cat > "$0.new" && chmod 755 "$0.new" && mv -f "$0.new" "$0"', MCP_COMMAND_PATH], { input: COMMAND });
      if (command.code !== 0) throw new ClusterError("failed", `${MCP_COMMAND_PATH} couldn't be written into the container${command.errors ? `: ${command.errors.trim().slice(0, 300)}` : "."}`);
    },

    holdMcp: (pod, onOpening) => {
      let stopped = false;
      let stream: ContainerStream | undefined;
      let settle: (said: string | undefined) => void = () => undefined;
      const ready = new Promise<string | undefined>((resolve) => {
        settle = resolve;
      });
      let rest = "";
      const ended = (async () => {
        const namespace = await cluster.namespace();
        if (stopped) {
          // Let go before it opened: whoever waits for it to be ready is told, and doesn't wait on.
          settle("The hold on its MCP servers was let go.");
          return;
        }
        // Its input stays open and empty: its end is what tells the hold that sluis let go.
        stream = cluster.stream(`${pods(namespace)}/${q(pod)}/exec?container=${CONTAINER}&command=sh&command=-c&command=${q(HOLD)}&stdin=true&stdout=true&stderr=true`);
        stream.onOutput((channel, data) => {
          if (channel !== 1 || rest.length > 4096) return;
          const lines = (rest + data.toString("utf8")).split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) {
            const said = holdLine(line);
            if (said?.kind === "ready") settle(undefined);
            else if (said?.kind === "lacks") settle(`Its image has no ${said.program}, which sluis's MCP servers need.`);
            else if (said?.kind === "opening") onOpening({ session: said.session, server: said.server, token: said.token });
          }
        });
        await stream.opened;
        const end = await stream.closed;
        settle(end.code === 3 ? `The container's ${SLUIS_FOLDER} couldn't take the MCP servers' pipes.` : "The hold on its MCP servers ended.");
      })().catch((error: unknown) => settle(error instanceof Error ? error.message : "The hold on its MCP servers couldn't be opened."));
      return {
        ready,
        ended,
        stop: () => {
          stopped = true;
          stream?.endInput();
          stream?.close();
        },
      };
    },

    mcpSession: (pod, session) => {
      if (!isSessionName(session)) throw new ClusterError("rejected", "That isn't the name of an MCP session.");
      // The session's name is the script's own first word, so nothing of it is read as a command.
      return deferred(cluster.namespace().then((namespace) => cluster.stream(`${pods(namespace)}/${q(pod)}/exec?container=${CONTAINER}&command=sh&command=-c&command=${q(SESSION)}&command=${q(session)}&stdin=true&stdout=true&stderr=true`)));
    },

    refuseMcp: async (pod, session, words) => {
      if (!isSessionName(session)) throw new ClusterError("rejected", "That isn't the name of an MCP session.");
      await run(pod, ["sh", "-c", REFUSE, session], { input: `${words.replace(/\s+/g, " ").slice(0, 1000)}\n` });
    },

    mcpServe: (pod, server) => {
      let environment: string;
      try {
        environment = serverEnvironment(server.env);
      } catch (error) {
        throw new ClusterError("rejected", error instanceof Error ? error.message : "The server's environment can't go into the container.");
      }
      // The command and each argument are words of the exec, which no shell reads.
      const words = ["sh", "-c", SERVE, SERVE_NAME, server.command, ...server.args].map((word) => `command=${q(word)}`).join("&");
      const stream = deferred(cluster.namespace().then((namespace) => cluster.stream(`${pods(namespace)}/${q(pod)}/exec?container=${CONTAINER}&${words}&stdin=true&stdout=true&stderr=true`)));
      // Its environment before anything the caller writes: writes go in the order they're made.
      void stream.write(environment).catch(() => undefined);
      return stream;
    },

    cameUp: async (name) => {
      // Null takes the field away, and takes nothing from a Job that has none.
      await cluster.call("PATCH", `${jobs(await cluster.namespace())}/${q(name)}`, anything, { body: { spec: { activeDeadlineSeconds: null } }, contentType: "application/merge-patch+json" });
    },

    go: async (pod) => {
      const went = await run(pod, ["sh", "-c", `: > ${SLUIS_FOLDER}/go`]);
      if (went.code !== 0) throw new ClusterError("failed", `The container couldn't be told to go on${went.errors ? `: ${went.errors.trim().slice(0, 300)}` : "."}`);
    },
    progress,

    watch: (pod, onProgress) => {
      let stopped = false;
      let stream: ContainerStream | undefined;
      const seen: Progress = { running: false, tooLong: false };
      let rest = "";
      const ended = (async () => {
        const namespace = await cluster.namespace();
        if (stopped) return;
        stream = cluster.stream(`${pods(namespace)}/${q(pod)}/exec?container=${CONTAINER}&command=sh&command=-c&command=${q(WATCH)}&stdout=true&stderr=true`);
        stream.onOutput((channel, data) => {
          if (channel !== 1 || rest.length > 4096) return;
          const lines = (rest + data.toString("utf8")).split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) {
            if (line === "running") seen.running = true;
            else if (line === "too-long") seen.tooLong = true;
            else if (line.startsWith("memory ")) {
              const guarded = endedForMemoryOf(line.slice(7));
              if (!guarded) continue;
              seen.endedForMemory = guarded;
            }
            else if (line.startsWith("exit ")) {
              const exit = exitOf(line.slice(5));
              if (exit === undefined) continue;
              seen.exit = exit;
            } else continue;
            if (line !== "too-long") onProgress({ ...seen });
          }
        });
        await stream.opened;
        await stream.closed;
      })().catch(() => undefined);
      return {
        ended,
        stop: () => {
          stopped = true;
          stream?.close();
        },
      };
    },

    stop: async (pod) => void (await run(pod, ["sh", "-c", END_ALL])),
    remove,

    holdsNetwork: async (pod) => {
      const word = (await run(pod, ["sh", "-c", TRY_NETWORK], { maxOutput: 4096 })).out.toString("utf8").trim();
      return word === "open" ? false : word === "closed" ? true : undefined;
    },

    testNetwork: async ({ everyMs = 1000, withinMs = NETWORK_TEST_SECONDS * 1000 } = {}) => {
      const namespace = await cluster.namespace();
      const name = `sluis-network-test-${[...randomBytes(6)].map((byte) => ALPHABET[byte % ALPHABET.length]).join("")}`;
      const didnt = (why: string) => new ClusterError("failed", `The test container didn't run: ${why}`);
      await cluster.call("POST", jobs(namespace), made, { body: networkTestJobOf(name) });
      try {
        const until = Date.now() + withinMs;
        for (;;) {
          const pod = (await cluster.call("GET", `${pods(namespace)}?labelSelector=${q(`job-name=${name}`)}`, podList)).items[0];
          const state = pod?.status?.containerStatuses?.find((container) => container.name === NETWORK_TEST)?.state;
          if (pod && (state?.terminated || pod.status?.phase === "Succeeded" || pod.status?.phase === "Failed")) {
            const word = (await cluster.text(`${pods(namespace)}/${q(pod.metadata.name)}/log?container=${NETWORK_TEST}`, { maxBytes: 4096 })).trim().split("\n").at(-1);
            if (word === "open") return false;
            if (word === "closed") return true;
            throw new ClusterError("failed", "The test container couldn't tell: it found nothing to try the network with.");
          }
          if (state?.waiting?.reason && STUCK.has(state.waiting.reason)) throw didnt(cut(state.waiting.message) ?? state.waiting.reason);
          if (!pod) {
            const said = await whyNoPod(namespace, name);
            if (said) throw didnt(said);
          }
          if (Date.now() >= until) throw new ClusterError("silent", `The test container didn't finish within ${Math.round(withinMs / 1000)} seconds. Try again once the cluster has fetched ${NETWORK_TEST_IMAGE}.`);
          await new Promise((resolve) => setTimeout(resolve, everyMs));
        }
      } finally {
        await remove(name).catch(() => undefined);
      }
    },

    lookUp: async (pod, names) => {
      const said = (await run(pod, ["sh", "-c", LOOK_UP, "sluis-look-up", ...names], { maxOutput: 64 * 1024 })).out.toString("utf8");
      if (said.trim() === "no-lookup") throw new ClusterError("failed", `The image can't look a name up: it has neither getent nor nslookup. List ${names.join(" and ")} by ${names.length > 1 ? "their addresses" : "its address"} instead, or start it from another image.`);
      const found = new Map<string, string[]>(names.map((name) => [name, []]));
      for (const line of said.split("\n")) {
        const [name = "", address = ""] = line.trim().split(/\s+/);
        const addresses = found.get(name);
        if (addresses && /^\d{1,3}(\.\d{1,3}){3}$/.test(address) && networkAddressOf(address) && !addresses.includes(address)) addresses.push(address);
      }
      return found;
    },

    allow: async (name, to) => {
      if (to.length === 0) return;
      const namespace = await cluster.namespace();
      const job = await cluster.call("GET", `${jobs(namespace)}/${q(name)}`, made);
      await cluster.call("POST", policies(namespace), anything, { body: namesPolicyOf(name, job.metadata.uid, to) });
    },
  };
}

/** Takes a stream that's still being opened as one that is: what's asked of it waits for it. */
function deferred(coming: Promise<ContainerStream>): ContainerStream {
  const listeners: ((channel: 1 | 2, data: Buffer) => void)[] = [];
  let closing = false;
  let stream: ContainerStream | undefined;
  const ready = coming.then((made) => {
    stream = made;
    made.onOutput((channel, data) => {
      for (const listener of listeners) listener(channel, data);
    });
    if (closing) made.close();
    return made;
  });
  const opened = ready.then((made) => made.opened);
  opened.catch(() => undefined);
  return {
    opened,
    closed: ready.then(
      (made) => made.closed,
      () => ({}),
    ),
    onOutput: (listener) => void listeners.push(listener),
    write: async (data) => (await ready).write(data),
    resize: (columns, rows) => void ready.then((made) => made.resize(columns, rows)).catch(() => undefined),
    endInput: () => stream?.endInput(),
    pause: () => stream?.pause(),
    resume: () => stream?.resume(),
    close: () => {
      closing = true;
      stream?.close();
    },
  };
}

/** Feeds a program its input and takes its output until its stream is over. */
async function collect(stream: ContainerStream, options: RunOptions): Promise<RunResult> {
  const out: Buffer[] = [];
  let size = 0;
  let errors = "";
  let failure: ClusterError | undefined;
  let busy: Promise<void> = Promise.resolve();
  const maxOutput = options.maxOutput ?? 4 * 1024 * 1024;

  stream.onOutput((channel, data) => {
    if (channel === 2) {
      if (errors.length < 4000) errors += data.toString("utf8").slice(0, 4000 - errors.length);
      return;
    }
    if (options.onOutput) {
      // One piece at a time, in order, and nothing more from the cluster while a piece is being taken.
      stream.pause();
      busy = busy
        .then(() => options.onOutput?.(data))
        .catch(() => {
          failure ??= new ClusterError("failed", "What the container sent couldn't be passed on.");
          stream.close();
        })
        .finally(() => stream.resume());
      return;
    }
    size += data.length;
    if (size > maxOutput) {
      failure ??= new ClusterError("failed", "The container sent more than sluis takes for this.");
      stream.close();
    } else out.push(data);
  });

  await stream.opened;
  if (options.input !== undefined) {
    try {
      if (typeof options.input === "string" || Buffer.isBuffer(options.input)) await stream.write(options.input);
      else for await (const piece of options.input) await stream.write(piece);
      stream.endInput();
    } catch (error) {
      stream.close();
      failure ??= error instanceof ClusterError ? error : new ClusterError("failed", "What was to be sent to the container couldn't be read.");
    }
  }
  const end = await stream.closed;
  await busy;
  if (failure) throw failure;
  return { ...(end.code !== undefined ? { code: end.code } : {}), out: Buffer.concat(out), errors };
}
