/**
 * What sluis's own variables say of this machine (PLAN.md M38; core's variables.ts): its name,
 * my user name and home folder, and its address, on its network and as a cluster reaches it.
 *
 * An address comes from the system's own routes: a UDP socket that's connected to an address
 * gets the address this machine would send from, and sends nothing. Towards a cluster's server
 * that's the address the cluster's side of that network has for this machine: Minikube's machine
 * on a Mac is on a network of its own with it, where this machine is 192.168.64.1
 * (docs/notes/terminals.md). A cluster reached at localhost, such as kind's or Docker
 * Desktop's, reaches this machine at its address on the network.
 */
import { createSocket } from "node:dgram";
import { homedir, hostname, userInfo } from "node:os";
import type { MachineFacts } from "@planner/core";

/** An address outside this machine's networks, so the route to it is the usual one. It's kept for documents (RFC 5737), and nothing is sent to it. */
const ELSEWHERE = "192.0.2.1";
/** How long a name may take to be looked up: a cluster's that can't be found now shouldn't hold a start up. */
const LOOKUP_MS = 1_500;

/** The address this machine sends from towards a host, or nothing while it has no way there. */
export function addressTowards(host: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    let done = false;
    const finish = (address?: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Closed already.
      }
      resolve(address);
    };
    const timer = setTimeout(finish, LOOKUP_MS);
    socket.once("error", () => finish());
    try {
      // Any port will do: no packet goes out.
      socket.connect(9, host, () => {
        try {
          finish(socket.address().address);
        } catch {
          finish();
        }
      });
    } catch {
      finish();
    }
  });
}

const isOwn = (address: string): boolean => address.startsWith("127.") || address === "0.0.0.0";

/** The host of a cluster's server, such as https://192.168.64.2:8443. */
function hostOf(server: string): string | undefined {
  try {
    return new URL(server).hostname.replace(/^\[|\]$/g, "") || undefined;
  } catch {
    return undefined;
  }
}

/** Where the store reads the machine from. `cluster` is the address of the server of the cluster to see it from, when there's one. */
export type ReadMachine = (cluster: string | undefined) => Promise<MachineFacts>;

export const readMachine: ReadMachine = async (cluster) => {
  const host = cluster === undefined ? undefined : hostOf(cluster);
  const [usual, towards] = await Promise.all([addressTowards(ELSEWHERE), host === undefined ? undefined : addressTowards(host)]);
  const address = usual !== undefined && !isOwn(usual) ? usual : "127.0.0.1";
  return {
    address,
    clusterAddress: towards !== undefined && !isOwn(towards) ? towards : address,
    name: hostname(),
    user: userName(),
    home: homedir(),
    system: process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux",
  };
};

function userName(): string {
  try {
    return userInfo().username;
  } catch {
    // A user the system has no entry for, as in some containers.
    return process.env.USER ?? process.env.USERNAME ?? "user";
  }
}
