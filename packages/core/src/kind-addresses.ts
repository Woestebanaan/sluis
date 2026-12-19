/**
 * The addresses a kind of terminal needs, and whether a network lets each through, from the
 * settings alone (PLAN.md M33): each address its config files and its environment name (an `http://` or `https://`
 * address, with its port, or 443 and 80 without one) and each entry of its network's list, held
 * against that network. New terminal says it for the network and the cluster chosen, before any
 * container, and `read_settings` for each kind. Until 2026-12-19 a kind could be tested from
 * inside a cluster too; that's gone ("its confusing").
 *
 * Pure: no clock, no cluster.
 */
import { networkAddressOf, networkNameOf, privateRanges, reachesNothing, type TerminalNetworkChoice, type TerminalProfile } from "./terminals";

/** Where an address came from, beside a config file's path and a name in its environment. */
const FROM_THE_LIST = "the network's list";

/** What of a kind names addresses. */
type KindTexts = Pick<TerminalProfile, "files" | "env">;

/** At most this many addresses are checked: a config file can name any number. */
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
 * What a kind needs to reach: the addresses its config files and its environment's texts name, then the entries of its
 * network's list while that's its network (an address or a name, not a range), each once with
 * where it's named. A start may choose another network than its kind's: `choice` is that.
 */
export function kindAddresses(kind: KindTexts, choice: TerminalNetworkChoice): KindAddress[] {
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
  for (const file of kind.files ?? []) for (const address of addressesInText(file.text)) add(address.host, address.port, file.path);
  for (const [name, text] of Object.entries(kind.env ?? {})) for (const address of addressesInText(text)) add(address.host, address.port, `${name} in its environment`);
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
const isLoopback = (host: string): boolean => host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host) || host === "0.0.0.0";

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
function kindAddressVerdict(address: Pick<KindAddress, "host" | "port">, choice: TerminalNetworkChoice, held?: boolean): Pick<KindAddressCheck, "verdict" | "words"> {
  const { host, port } = address;
  if (isLoopback(host)) {
    return { verdict: "itself", words: "That's the container itself, not this computer. Name this computer as the cluster reaches it, such as host.minikube.internal from Minikube." };
  }
  if (held === false) return { verdict: "through", words: "The cluster doesn't hold a terminal to its network, so nothing is kept back." };
  if (reachesNothing(choice)) return { verdict: "blocked", words: `Nothing is listed. Add ${kindAddressLabel(address)}.` };
  const listIt = `Choose The addresses listed, and list ${kindAddressLabel(address)}.`;
  if (choice.network === "internet") {
    if (isIpv4(host)) {
      return privateRanges().some((range) => inRange(host, range)) ? { verdict: "blocked", words: `A private address, which the internet leaves out. ${listIt}` } : { verdict: "through", words: "The internet lets it through." };
    }
    if (LOCAL_NAME.test(host)) return { verdict: "blocked", words: `A cluster's or a local network's name, most likely a private address, which the internet leaves out. ${listIt}` };
    return { verdict: "maybe", words: "Let through if the address it has in the cluster isn't a private one." };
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

/** Each address a kind needs, with how the network treats it: what New terminal says before any container. */
export function kindAddressChecks(kind: KindTexts, choice: TerminalNetworkChoice, held?: boolean): KindAddressCheck[] {
  return kindAddresses(kind, choice).map((address) => ({ ...address, ...kindAddressVerdict(address, choice, held) }));
}
