/**
 * kubectl's files, read by hand (PLAN.md M31; docs/notes/terminals.md, "kubectl's own sign-in"
 * and "The first box, on Minikube"). The setting `terminals.clusters.kubeconfig` names them; they're
 * merged as kubectl merges the variable KUBECONFIG's list: the first file to name a cluster, a
 * user or a context wins. A file that isn't there or can't be read is said, and the others are
 * used.
 *
 * Two things come out, kept apart. What a context is, for its row on the settings page:
 * where it is and how it signs in, never with what. And a context's sign-in, for the client
 * alone (client.ts): read again at each use, kept nowhere, sent to no one but its cluster
 * (CLAUDE.md, hard rules 7 and 9). Nothing here writes a file or starts a program: a context
 * that signs in through one is described and can't be used.
 */
import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import type { SignInKind } from "@planner/core";
import { parse } from "yaml";
import { z } from "zod";

const text = z.string().optional();

const clusterSchema = z.looseObject({
  server: text,
  "certificate-authority": text,
  "certificate-authority-data": text,
  "tls-server-name": text,
  "insecure-skip-tls-verify": z.boolean().optional(),
  "proxy-url": text,
});
const userSchema = z.looseObject({
  token: text,
  tokenFile: text,
  "client-certificate": text,
  "client-certificate-data": text,
  "client-key": text,
  "client-key-data": text,
  exec: z.looseObject({ command: text }).optional(),
  "auth-provider": z.looseObject({ name: text }).optional(),
  username: text,
  password: text,
});
const contextSchema = z.looseObject({ cluster: text, user: text, namespace: text });

const fileSchema = z.looseObject({
  clusters: z.array(z.looseObject({ name: z.string(), cluster: clusterSchema.nullish() })).nullish(),
  users: z.array(z.looseObject({ name: z.string(), user: userSchema.nullish() })).nullish(),
  contexts: z.array(z.looseObject({ name: z.string(), context: contextSchema.nullish() })).nullish(),
});

/** Where an entry came from: the file as the setting writes it, and its folder, which the paths in it start from. */
interface From {
  file: string;
  folder: string;
}
type Cluster = z.infer<typeof clusterSchema> & From;
type User = z.infer<typeof userSchema> & From;
type Context = z.infer<typeof contextSchema> & From;

export interface Kubeconfig {
  /** Each file of the setting, with what's wrong with it when it couldn't be used. */
  files: { path: string; problem?: string }[];
  clusters: ReadonlyMap<string, Cluster>;
  users: ReadonlyMap<string, User>;
  contexts: ReadonlyMap<string, Context>;
}

export interface ReadOptions {
  /** The folder `~` stands for. */
  home?: string;
  /** Reads a file. The tests give their own. */
  read?: (path: string) => Promise<Buffer>;
}

const reader = (options: ReadOptions) => options.read ?? ((path: string) => readFile(path));
const atHome = (path: string, home: string) => (path === "~" ? home : path.startsWith("~/") || path.startsWith("~\\") ? home + path.slice(1) : path);

/** Reads kubectl's files in the setting's order and merges them. Never throws: what's wrong with a file is in its line. */
export async function readKubeconfig(paths: readonly string[], options: ReadOptions = {}): Promise<Kubeconfig> {
  const home = options.home ?? homedir();
  const read = reader(options);
  const files: Kubeconfig["files"] = [];
  const clusters = new Map<string, Cluster>();
  const users = new Map<string, User>();
  const contexts = new Map<string, Context>();

  for (const path of paths) {
    const absolute = resolve(atHome(path, home));
    let content: string;
    try {
      content = (await read(absolute)).toString("utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      files.push({ path, problem: code === "ENOENT" ? "This file isn't there." : code === "EACCES" || code === "EPERM" ? "sluis may not read this file." : "This file couldn't be read." });
      continue;
    }
    let parsed: z.infer<typeof fileSchema>;
    try {
      parsed = fileSchema.parse(parse(content) ?? {});
    } catch {
      // Never the parser's own words: they can quote the line they stumbled on, and a line here can be a token.
      files.push({ path, problem: "This isn't a file kubectl would read: it isn't YAML with clusters, users and contexts." });
      continue;
    }
    files.push({ path });
    const from: From = { file: path, folder: dirname(absolute) };
    for (const entry of parsed.clusters ?? []) if (!clusters.has(entry.name)) clusters.set(entry.name, { ...entry.cluster, ...from });
    for (const entry of parsed.users ?? []) if (!users.has(entry.name)) users.set(entry.name, { ...entry.user, ...from });
    for (const entry of parsed.contexts ?? []) if (!contexts.has(entry.name)) contexts.set(entry.name, { ...entry.context, ...from });
  }
  return { files, clusters, users, contexts };
}

/** A context as its row shows it: nothing here is a sign-in. */
export interface ContextDescription {
  name: string;
  cluster: string;
  user: string;
  server: string;
  namespace: string;
  file: string;
  signIn: SignInKind[];
  /** The program it signs in through, by its name alone. */
  program?: string;
  tokenRunsOut?: string;
  certificateRunsOut?: string;
  /** Why sluis can't use it, in a sentence. */
  cant?: string;
}

/** A file a kubeconfig points at, from that kubeconfig's own folder. */
const beside = (from: From, path: string, home: string) => {
  const named = atHome(path, home);
  return isAbsolute(named) ? named : resolve(from.folder, named);
};

/** The day a token says it runs out, when it's the kind that says: a service account's is. Nothing is checked, and nothing is kept. */
function tokenDay(token: string): string | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[1] === undefined) return undefined;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const expires = z.object({ exp: z.number().positive() }).safeParse(claims);
    return expires.success ? new Date(expires.data.exp * 1000).toISOString() : undefined;
  } catch {
    return undefined;
  }
}

function certificateDay(pem: Buffer): string | undefined {
  try {
    return new Date(new X509Certificate(pem).validTo).toISOString();
  } catch {
    return undefined;
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Why a context can't be used, or nothing. */
function whyNot(cluster: Cluster | undefined, user: User | undefined): string | undefined {
  if (!cluster?.server) return "kubectl's file has no address for its cluster.";
  let address: URL;
  try {
    address = new URL(cluster.server);
  } catch {
    return "Its cluster's address in kubectl's file isn't one.";
  }
  if (address.protocol !== "https:" && !(address.protocol === "http:" && LOOPBACK.has(address.hostname))) return "Its address isn't https, and sluis sends a sign-in only over https.";
  if (cluster["insecure-skip-tls-verify"]) return "It's set not to check the cluster's certificate, and sluis sends nothing to a cluster it can't check.";
  if (cluster["proxy-url"]) return "It's reached through a proxy, which sluis doesn't do yet.";
  if (user?.exec || user?.["auth-provider"]) return "It signs in through a program, which sluis doesn't run yet.";
  if (user?.username || user?.password) return "It signs in with a password, which sluis doesn't send.";
  if (!user || !(user.token || user.tokenFile || user["client-certificate"] || user["client-certificate-data"])) return "kubectl's file has no sign-in for it.";
  return undefined;
}

/** Every context of the files, in their order. Reads a certificate or a token's file only for the day it runs out. */
export async function describeContexts(config: Kubeconfig, options: ReadOptions = {}): Promise<ContextDescription[]> {
  const home = options.home ?? homedir();
  const read = reader(options);
  const quietly = async (path: string) => read(path).catch(() => undefined);
  const described: ContextDescription[] = [];

  for (const [name, context] of config.contexts) {
    const cluster = context.cluster === undefined ? undefined : config.clusters.get(context.cluster);
    const user = context.user === undefined ? undefined : config.users.get(context.user);
    const signIn: SignInKind[] = [];
    let program: string | undefined;
    let tokenRunsOut: string | undefined;
    let certificateRunsOut: string | undefined;

    if (user) {
      const helper = user.exec?.command ?? user["auth-provider"]?.name;
      if (user.exec || user["auth-provider"]) {
        signIn.push("program");
        if (helper) program = basename(helper);
      }
      if (user.token || user.tokenFile) {
        signIn.push("token");
        const token = user.token ?? (user.tokenFile ? (await quietly(beside(user, user.tokenFile, home)))?.toString("utf8").trim() : undefined);
        if (token) tokenRunsOut = tokenDay(token);
      }
      if (user["client-certificate"] || user["client-certificate-data"]) {
        signIn.push("certificate");
        const pem = user["client-certificate-data"] ? Buffer.from(user["client-certificate-data"], "base64") : user["client-certificate"] ? await quietly(beside(user, user["client-certificate"], home)) : undefined;
        if (pem) certificateRunsOut = certificateDay(pem);
      }
      if (user.username || user.password) signIn.push("password");
    }

    const cant = whyNot(cluster, user);
    described.push({
      name,
      cluster: context.cluster ?? "",
      user: context.user ?? "",
      server: cluster?.server ?? "",
      namespace: context.namespace || "default",
      file: context.file,
      signIn,
      ...(program ? { program } : {}),
      ...(tokenRunsOut ? { tokenRunsOut } : {}),
      ...(certificateRunsOut ? { certificateRunsOut } : {}),
      ...(cant ? { cant } : {}),
    });
  }
  return described;
}

/** What a client signs in with: read for one use and handed to nothing else. */
export interface SignIn {
  server: string;
  namespace: string;
  ca?: Buffer;
  certificate?: Buffer;
  key?: Buffer;
  token?: string;
  /** The name the cluster's certificate is checked against, when it isn't the address's. */
  serverName?: string;
}

/** A context can't be used, said in a sentence that names no sign-in. */
export class KubeconfigError extends Error {
  override readonly name = "KubeconfigError";
}

/** A context's sign-in, from the files as they are now. Throws a KubeconfigError when the context can't be used. */
export async function signInOf(config: Kubeconfig, name: string, options: ReadOptions = {}): Promise<SignIn> {
  const home = options.home ?? homedir();
  const read = reader(options);
  const context = config.contexts.get(name);
  if (!context) throw new KubeconfigError(`kubectl's file no longer has a context ${name}. Switch on one it has, in Settings under Terminals.`);
  const cluster = context.cluster === undefined ? undefined : config.clusters.get(context.cluster);
  const user = context.user === undefined ? undefined : config.users.get(context.user);
  const cant = whyNot(cluster, user);
  if (cant || !cluster?.server || !user) throw new KubeconfigError(`sluis can't use the context ${name}: ${cant ?? "kubectl's file has no sign-in for it."}`);

  const pointed = async (what: string, path: string): Promise<Buffer> => {
    try {
      return await read(beside(user, path, home));
    } catch {
      throw new KubeconfigError(`sluis can't use the context ${name}: the file kubectl's file names for its ${what} couldn't be read.`);
    }
  };
  const part = async (what: string, owner: From, data: string | undefined, path: string | undefined): Promise<Buffer | undefined> => {
    if (data) return Buffer.from(data, "base64");
    if (!path) return undefined;
    try {
      return await read(beside(owner, path, home));
    } catch {
      throw new KubeconfigError(`sluis can't use the context ${name}: the file kubectl's file names for its ${what} couldn't be read.`);
    }
  };

  const ca = await part("certificate authority", cluster, cluster["certificate-authority-data"], cluster["certificate-authority"]);
  const certificate = await part("client certificate", user, user["client-certificate-data"], user["client-certificate"]);
  const key = await part("client key", user, user["client-key-data"], user["client-key"]);
  const token = user.token ?? (user.tokenFile ? (await pointed("token", user.tokenFile)).toString("utf8").trim() : undefined);
  return {
    server: cluster.server.replace(/\/+$/, ""),
    namespace: context.namespace || "default",
    ...(ca ? { ca } : {}),
    ...(certificate ? { certificate } : {}),
    ...(key ? { key } : {}),
    ...(token ? { token } : {}),
    ...(cluster["tls-server-name"] ? { serverName: cluster["tls-server-name"] } : {}),
  };
}

/** Every file kubectl's files are or point at for a certificate, a key or a token: none of them may reach a container. */
export function sensitiveFiles(config: Kubeconfig, paths: readonly string[], options: ReadOptions = {}): string[] {
  const home = options.home ?? homedir();
  const files = new Set(paths.map((path) => resolve(atHome(path, home))));
  for (const cluster of config.clusters.values()) if (cluster["certificate-authority"]) files.add(beside(cluster, cluster["certificate-authority"], home));
  for (const user of config.users.values()) {
    for (const path of [user["client-certificate"], user["client-key"], user.tokenFile]) if (path) files.add(beside(user, path, home));
  }
  return [...files];
}
