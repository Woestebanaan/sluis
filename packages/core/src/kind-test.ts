/**
 * A kind of terminal tested, on my click (PLAN.md M33, "A kind tested, on my click"): which
 * addresses a kind needs, and whether its network lets each through. Two parts, as the plan has
 * them. From the settings alone (`kindAddressChecks`): each address its config files name (an
 * `http://` or `https://` address, with its port, or 443 and 80 without one) and each entry of
 * its network's list, held against that network, so Settings and New terminal can say it before
 * any container. From inside the cluster: the api has a small container with the kind's network
 * look each name up and try each address and port (packages/clusters, `testKind`), and what it
 * found is kept per kind and cluster (`kindTestSchema`), said here in words for the page and for
 * `read_settings`.
 *
 * What it doesn't test: a key (no secret goes into the test), what a server answers once reached,
 * whether the image can be fetched, the setup and the program.
 *
 * Pure: no clock, no cluster.
 */
import { z } from "zod";
import { networkAddressOf, networkNameOf, privateRanges, TERMINAL_NETWORKS, type TerminalNetworkChoice, type TerminalProfile } from "./terminals";

/** Where an address came from: a config file's path, or the network's list. */
const FROM_THE_LIST = "the network's list";

/** At most this many addresses are checked and tried: each that doesn't answer takes three seconds. */
const MOST_ADDRESSES = 20;

/** An address a kind needs: a name or an IPv4 address, its port when one is known, and where it's named. */
export interface KindAddress {
  host: string;
  port?: number;
  from: string[];
}

export const kindAddressLabel = (address: Pick<KindAddress, "host" | "port">): string => (address.port === undefined ? address.host : `${address.host}:${address.port}`);

/** An `http://` or `https://` address in text: its scheme, its host (IPv6 in brackets) and its port. */
const URL_IN_TEXT = /\b(https?):\/\/(?:[^@/?#\s"'<>`]*@)?(\[[^\]\s]*\]|[^:/?#\s"'<>`\\,;)}\]]+)(?::(\d{1,5}))?/gi;

/** The addresses a config file's text names, as `http://` or `https://` addresses: IPv4 and names, with their ports. */
function addressesInText(text: string): { host: string; port: number }[] {
  return [...text.matchAll(URL_IN_TEXT)].flatMap((match): { host: string; port: number }[] => {
    const [, scheme = "", rawHost = "", rawPort] = match;
    const host = rawHost.toLowerCase().replace(/\.$/, "");
    // IPv6, and a template's placeholder: neither is something to try.
    if (host === "" || host.startsWith("[") || /[$%{}]/.test(host)) return [];
    const port = rawPort === undefined ? (scheme.toLowerCase() === "https" ? 443 : 80) : Number(rawPort);
    return port >= 1 && port <= 65_535 ? [{ host, port }] : [];
  });
}

/**
 * What a kind needs to reach: the addresses its config files name, then the entries of its
 * network's list while that's its network (an address or a name, not a range), each once with
 * where it's named. A start may choose another network than its kind's: `choice` is that.
 */
export function kindAddresses(files: TerminalProfile["files"], choice: TerminalNetworkChoice): KindAddress[] {
  const found = new Map<string, KindAddress>();
  const add = (host: string, port: number | undefined, from: string) => {
    const key = kindAddressLabel({ host, ...(port === undefined ? {} : { port }) });
    const known = found.get(key);
    if (known) {
      if (!known.from.includes(from)) known.from.push(from);
    } else if (found.size < MOST_ADDRESSES) {
      found.set(key, { host, ...(port === undefined ? {} : { port }), from: [from] });
    }
  };
  for (const file of files ?? []) for (const address of addressesInText(file.text)) add(address.host, address.port, file.path);
  if (choice.network === "addresses") {
    for (const entry of choice.addresses) {
      const named = networkNameOf(entry);
      if (named) {
        add(named.name, named.port, FROM_THE_LIST);
        continue;
      }
      const address = networkAddressOf(entry);
      // A range is let through as it is: there's no one address of it to try.
      if (address && address.cidr.endsWith("/32")) add(address.cidr.slice(0, -3), address.port, FROM_THE_LIST);
    }
  }
  return [...found.values()];
}

const isIpv4 = (host: string): boolean => networkAddressOf(host) !== undefined && !host.includes("/") && !host.includes(":");
const ipNumber = (ip: string): number => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
/** Whether an IPv4 address is in a range written as `a.b.c.d/n`. */
function inRange(ip: string, cidr: string): boolean {
  const [base = "", bits = "32"] = cidr.split("/");
  const size = 2 ** (32 - Number(bits));
  const start = Math.floor(ipNumber(base) / size) * size;
  const at = ipNumber(ip);
  return at >= start && at < start + size;
}

/** The container itself: what a program in it reaches as localhost is the container, not this computer. */
export const isLoopback = (host: string): boolean => host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host) || host === "0.0.0.0";

/** A name that's most likely a private address: a cluster's service, a local network's, or Minikube's or Docker's name for the computer. */
const LOCAL_NAME = /(^[^.]+$)|\.(internal|local|lan|localdomain|home\.arpa|svc|cluster\.local)$/;

/** How a kind's network treats an address, from the settings alone. */
type KindAddressVerdict = "through" | "blocked" | "itself" | "maybe";

export interface KindAddressCheck extends KindAddress {
  verdict: KindAddressVerdict;
  /** What it means, in a sentence that follows the address. */
  words: string;
}

/**
 * How a network treats one address, from the settings alone, on a cluster whose word is `held`:
 * one known not to hold a terminal to its network keeps nothing back, whatever the network says,
 * and to list an address there is no advice, since a list can't be chosen.
 */
export function kindAddressVerdict(address: Pick<KindAddress, "host" | "port">, choice: TerminalNetworkChoice, held?: boolean): Pick<KindAddressCheck, "verdict" | "words"> {
  const { host, port } = address;
  if (isLoopback(host)) {
    return { verdict: "itself", words: "That's the container itself, not this computer. Name this computer as the cluster reaches it, such as host.minikube.internal from Minikube." };
  }
  if (held === false) return { verdict: "through", words: "The cluster doesn't hold a terminal to its network, so nothing is kept back." };
  if (choice.network === "none") return { verdict: "blocked", words: "None lets nothing through." };
  const listIt = `Choose The addresses listed, and list ${kindAddressLabel(address)}.`;
  if (choice.network === "internet") {
    if (isIpv4(host)) {
      return privateRanges().some((range) => inRange(host, range)) ? { verdict: "blocked", words: `A private address, which the internet leaves out. ${listIt}` } : { verdict: "through", words: "The internet lets it through." };
    }
    if (LOCAL_NAME.test(host)) return { verdict: "blocked", words: `A cluster's or a local network's name, most likely a private address, which the internet leaves out. ${listIt}` };
    return { verdict: "maybe", words: "Let through if the address it has in the cluster isn't a private one. Test it looks it up." };
  }
  const listed = choice.addresses.flatMap((entry) => {
    const named = networkNameOf(entry);
    if (named) return named.name === host ? [{ port: named.port }] : [];
    const range = networkAddressOf(entry);
    return range && isIpv4(host) && inRange(host, range.cidr) ? [{ port: range.port }] : [];
  });
  if (listed.some((one) => one.port === undefined || port === undefined || one.port === port)) return { verdict: "through", words: "It's in the list." };
  const ports = [...new Set(listed.flatMap((one) => (one.port === undefined ? [] : [one.port])))];
  if (ports.length > 0) return { verdict: "blocked", words: `It's in the list for port ${ports.join(" and ")} only. Add ${kindAddressLabel(address)}.` };
  if (!isIpv4(host)) return { verdict: "maybe", words: `It isn't in the list by name: let through only if the address it has in the cluster is. Add ${kindAddressLabel(address)}.` };
  return { verdict: "blocked", words: `It isn't in the list. Add ${kindAddressLabel(address)}.` };
}

/** What a test on a cluster that keeps nothing back is worth: the address answers, but not that its network lets it through. */
export const kindTestNotHeldWords = (context: string): string => `${context} doesn't hold a terminal to its network, so this doesn't say whether a cluster that does would let it through.`;

/** Each address a kind needs, with how the network treats it: what Settings and New terminal say before any container. */
export function kindAddressChecks(files: TerminalProfile["files"], choice: TerminalNetworkChoice, held?: boolean): KindAddressCheck[] {
  return kindAddresses(files, choice).map((address) => ({ ...address, ...kindAddressVerdict(address, choice, held) }));
}

/** What the test container tries: each address with a port, but never the container itself. */
export const kindTries = (addresses: readonly KindAddress[]): { host: string; port: number }[] =>
  addresses.flatMap((address) => (address.port === undefined || isLoopback(address.host) ? [] : [{ host: address.host, port: address.port }]));

// ---------------------------------------------------------------------------
// What the test container found, kept per kind and cluster
// ---------------------------------------------------------------------------

const KIND_TRY_RESULTS = ["reached", "refused", "silent", "not-found", "not-tried"] as const;

/** One address as the test container tried it: the addresses a name was found as, and what came of it. */
const kindTriedSchema = z.object({
  host: z.string(),
  port: z.number().int().optional(),
  found: z.array(z.string()).optional(),
  result: z.enum(KIND_TRY_RESULTS),
});
export type KindTried = z.infer<typeof kindTriedSchema>;

/**
 * A kind's last test on a cluster: what it tried, with where each address is named, and whether
 * that cluster held a terminal to its network as known then. `said` is why the test couldn't
 * run, and then nothing was tried.
 */
export const kindTestSchema = z.object({
  kind: z.string(),
  context: z.string(),
  server: z.string(),
  at: z.iso.datetime({ offset: true }),
  network: z.enum(TERMINAL_NETWORKS),
  tried: z.array(kindTriedSchema.extend({ from: z.array(z.string()) })),
  held: z.boolean().optional(),
  said: z.string().optional(),
});
export type KindTest = z.infer<typeof kindTestSchema>;

/** Every kind's last test on each cluster, as the page reads them. */
export const kindTestsSchema = z.object({ tests: z.array(kindTestSchema) });

/** The kind's own test, as the page asks for it: by its name, on an enabled context. */
export const kindTestRequestSchema = z.object({
  kind: z.string().trim().min(1).max(60),
  context: z.object({ name: z.string().min(1).max(253), server: z.string().min(1).max(2000) }),
});

/** Every address the kind needs, as tried: what the container found for those it tried, and not tried for the rest. */
export function kindTestTried(addresses: readonly KindAddress[], found: readonly KindTried[]): KindTest["tried"] {
  return addresses.map((address) => {
    const tried = found.find((one) => one.host === address.host && one.port === address.port);
    return { host: address.host, ...(address.port === undefined ? {} : { port: address.port }), from: [...address.from], ...(tried?.found ? { found: tried.found } : {}), result: tried?.result ?? "not-tried" };
  });
}

/** Whether a kept test is about the kind as it is now: the same network, and the same addresses. */
export function kindTestIsCurrent(test: Pick<KindTest, "network" | "tried">, kind: Pick<TerminalProfile, "files" | "network" | "addresses">): boolean {
  const now = kindAddresses(kind.files, kind).map(kindAddressLabel).sort();
  const then = test.tried.map(kindAddressLabel).sort();
  return test.network === kind.network && now.length === then.length && now.every((one, index) => one === then[index]);
}

/** What came of one address, in words that follow it. */
export function kindTriedWords(tried: Omit<KindTest["tried"][number], "from">, network: KindTest["network"]): string {
  const found = tried.found && tried.found.length > 0 ? `found as ${tried.found.join(", ")}, ` : "";
  switch (tried.result) {
    case "reached":
      return `${found}reached`;
    case "refused":
      return `${found}refused at once: nothing listens on that port, or the network turned it away`;
    case "silent":
      return `${found}no answer within 3 seconds: the network doesn't let it through, or nothing is there`;
    case "not-found":
      return network === "none" ? "not found: None lets not even the cluster's name server through" : "not found by the cluster's name server";
    case "not-tried":
      return isLoopback(tried.host) ? "not tried: that's the container itself" : "not tried: no port to try. List it with one, such as :443";
  }
}

/** A kept test in lines, for the page and for read_settings: what was tried and found, and what to make of it. */
export function kindTestLines(test: KindTest, kind: Pick<TerminalProfile, "files" | "network" | "addresses"> | undefined): string[] {
  if (test.said) return [`The test of ${test.kind} on ${test.context} couldn't run: ${test.said}`];
  const lines = [`Tested ${test.kind} on ${test.context} at ${test.at}${kind && !kindTestIsCurrent(test, kind) ? ", before the kind's network or addresses changed" : ""}.`];
  if (test.tried.length === 0) lines.push("It names no address to try: no config file names one, and its network lists none.");
  for (const tried of test.tried) lines.push(`${kindAddressLabel(tried)} (from ${tried.from.join(" and ")}): ${kindTriedWords(tried, test.network)}.`);
  if (test.held === false) lines.push(kindTestNotHeldWords(test.context));
  return lines;
}
