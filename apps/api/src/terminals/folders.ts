/**
 * A folder of mine, read for a terminal's copy (PLAN.md M31, "What a container gets", and rule
 * 9 in CLAUDE.md): what goes in, without what its `.gitignore` files leave out, with its `.git`
 * and its links as links, and then the archive that carries it into the container.
 *
 * Refused, with a line that says why: a folder that is, is in, or holds sluis's data folder,
 * the copies kept beside it, kubectl's files or a file one of them points at; and a copy of
 * more than 200 MB or 100,000 entries. A `.git/config` with a sign-in in it (a remote's address
 * with a name or a token in it, an `extraheader` line) goes in without them unless I say so.
 *
 * Only reads. Nothing here writes, moves or changes a file of mine, and nothing of a file's
 * content is held but the piece on its way and a `.git/config`.
 */
import type { Dirent } from "node:fs";
import { lstat, open, readdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { tarEnd, tarHeader, tarPadding } from "@planner/clusters";
import ignore, { type Ignore } from "ignore";

/** The most a terminal's copies may be, together (PLAN.md M31's budgets). */
export const COPIES_LIMIT_BYTES = 200 * 1000 * 1000;
/** The most entries one folder may have: a folder with more wants a narrower one, or a `.gitignore`. */
const MOST_ENTRIES = 100_000;
/** A `.gitignore` or `.git/config` bigger than this isn't one. */
const MOST_SMALL_FILE = 1024 * 1024;
/** How much of a file is read at once on its way into the archive. */
const PIECE = 256 * 1024;
/** How much of a SHA-256 the manifest keeps: enough to tell a changed file from a touched one. */
const SHORT_SUM = 16;

/** A place on this machine that never reaches a container, and what it is, for the line that says so. */
export interface Guarded {
  path: string;
  what: string;
}

/** Why a folder isn't copied, in plain words. */
export class FolderRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FolderRefusal";
  }
}

interface FolderEntry {
  /** Its path in the archive: the folder's name, then its path inside it. */
  path: string;
  /** Where it is on this machine. */
  from: string;
  type: "file" | "folder" | "link";
  linkTo?: string;
  /** A `.git/config` to go in without its sign-ins, unless I said otherwise. */
  gitConfig?: boolean;
}

/** The sign-ins a folder's `.git` holds: remote addresses with a name or token in them, and `extraheader` lines. */
export interface SignInsFound {
  addresses: number;
  headers: number;
}

/** A folder as it would be copied. */
export interface ReadFolder {
  /** Where it is, with every link in its own path followed. */
  path: string;
  /** Its name under /workspace. */
  name: string;
  files: number;
  bytes: number;
  /** Not there when its `.git` holds none. */
  signIns?: SignInsFound;
  entries: FolderEntry[];
}

const sizeWords = (bytes: number) => `${Math.round(bytes / 1_000_000).toLocaleString("en-US")} MB`;

/** `~` as the shell has it. */
export const withHome = (wanted: string, home = homedir()): string => (wanted === "~" ? home : wanted.startsWith("~/") || wanted.startsWith("~\\") ? path.join(home, wanted.slice(2)) : wanted);

/** Whether `inner` is `outer` or inside it. */
const within = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

async function really(place: string): Promise<string> {
  try {
    return await realpath(place);
  } catch {
    return path.resolve(place);
  }
}

/**
 * A remote's address without the name or token in it, and a `.git/config` without its
 * `extraheader` lines. An `ssh://` or `git://` address keeps its user, which is no secret, and
 * loses a password.
 */
export function withoutSignIns(text: string): { text: string } & SignInsFound {
  let addresses = 0;
  let headers = 0;
  const lines = text.split(/(?<=\n)/).filter((line) => {
    if (/^\s*extraheader\s*=/i.test(line)) {
      headers += 1;
      return false;
    }
    return true;
  });
  const cleaned = lines.join("").replace(/\b([a-z][a-z0-9+.-]*):\/\/([^\s/@"'<>]+)@/gi, (whole, scheme: string, userinfo: string) => {
    if (/^(https?|ftps?)$/i.test(scheme)) {
      addresses += 1;
      return `${scheme}://`;
    }
    const colon = userinfo.indexOf(":");
    if (colon === -1) return whole;
    addresses += 1;
    return `${scheme}://${userinfo.slice(0, colon)}@`;
  });
  return { text: cleaned, addresses, headers };
}

/** Whether a path inside a folder is a `.git`'s config: the repository's, or a submodule's under `.git/modules`. */
const isGitConfig = (inside: string): boolean => {
  const parts = inside.split("/");
  const git = parts.indexOf(".git");
  if (git === -1 || parts.at(-1) !== "config") return false;
  const rest = parts.slice(git + 1, -1);
  return rest.length === 0 || (rest[0] === "modules" && rest.length >= 2);
};

async function smallText(file: string): Promise<string | undefined> {
  try {
    const about = await lstat(file);
    if (!about.isFile() || about.size > MOST_SMALL_FILE) return undefined;
    return await readFile(file, "utf8");
  } catch {
    return undefined;
  }
}

/** A matcher for what one folder's `.gitignore` leaves out, with the folder it's in, relative to the copy's top. */
interface Rules {
  at: string;
  rules: Ignore;
}

/** Whether git would leave a path out: the deepest `.gitignore` that says anything about it decides. */
function leftOut(chain: readonly Rules[], inside: string, folder: boolean): boolean {
  let out = false;
  for (const { at, rules } of chain) {
    const relative = at === "" ? inside : inside.slice(at.length + 1);
    const verdict = rules.test(folder ? `${relative}/` : relative);
    if (verdict.ignored) out = true;
    else if (verdict.unignored) out = false;
  }
  return out;
}

/**
 * Reads a folder as it would be copied into a container. Throws a FolderRefusal with the line
 * to show when it can't be: it isn't there, isn't a folder, holds what never goes into a
 * container, or is more than a terminal takes.
 */
export async function readFolder(wanted: string, guarded: readonly Guarded[], options: { home?: string; limit?: number } = {}): Promise<ReadFolder> {
  const given = withHome(wanted.trim(), options.home);
  if (!path.isAbsolute(given)) throw new FolderRefusal(`Give the folder's whole path, such as ~/repos/shop. "${wanted.slice(0, 200)}" isn't one.`);
  let top: string;
  try {
    top = await realpath(given);
    if (!(await stat(top)).isDirectory()) throw new FolderRefusal(`${wanted} isn't a folder.`);
  } catch (error) {
    if (error instanceof FolderRefusal) throw error;
    throw new FolderRefusal(`There's no folder at ${wanted}, or sluis may not read it.`);
  }
  for (const place of guarded) {
    const kept = await really(place.path);
    if (within(top, kept)) throw new FolderRefusal(`${wanted} is in ${place.what}, which never goes into a container.`);
    if (within(kept, top)) throw new FolderRefusal(`${wanted} holds ${place.what}, which never goes into a container. Pick a folder inside it.`);
  }
  const name = path.basename(top);
  if (name === "" || name === "." || name === "..") throw new FolderRefusal(`${wanted} has no name to give it under /workspace. Pick a folder inside it.`);

  const limit = options.limit ?? COPIES_LIMIT_BYTES;
  const entries: FolderEntry[] = [{ path: name, from: top, type: "folder" }];
  let files = 0;
  let bytes = 0;
  const signIns: SignInsFound = { addresses: 0, headers: 0 };

  const rootRules: Rules[] = [];
  const exclude = await smallText(path.join(top, ".git", "info", "exclude"));
  if (exclude) rootRules.push({ at: "", rules: ignore().add(exclude) });

  /** Walks one folder: `inside` is its path under the top, `chain` the rules over it, `inGit` whether it's in a `.git`, which no rule leaves out. */
  const walk = async (inside: string, chain: readonly Rules[], inGit: boolean): Promise<void> => {
    const here = inside === "" ? top : path.join(top, ...inside.split("/"));
    let rules = chain;
    if (!inGit) {
      const own = await smallText(path.join(here, ".gitignore"));
      if (own) rules = [...chain, { at: inside, rules: ignore().add(own) }];
    }
    let listed: Dirent[];
    try {
      listed = await readdir(here, { withFileTypes: true });
    } catch {
      throw new FolderRefusal(`sluis may not read ${path.join(wanted, ...inside.split("/"))}, so the folder can't be copied whole.`);
    }
    listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const one of listed) {
      const at = inside === "" ? one.name : `${inside}/${one.name}`;
      const from = path.join(here, one.name);
      const about = await lstat(from).catch(() => undefined);
      if (!about) continue;
      const kind = about.isSymbolicLink() ? "link" : about.isDirectory() ? "folder" : about.isFile() ? "file" : undefined;
      // A socket, a pipe or a device is no file to copy.
      if (!kind) continue;
      const git = inGit || (kind === "folder" && one.name === ".git");
      if (!git && leftOut(rules, at, kind === "folder")) continue;
      if (entries.length >= MOST_ENTRIES) throw new FolderRefusal(`${wanted} has more than ${MOST_ENTRIES.toLocaleString("en-US")} files and folders without what its .gitignore leaves out. Pick a folder inside it, or leave more out in its .gitignore.`);
      if (kind === "link") {
        entries.push({ path: `${name}/${at}`, from, type: "link", linkTo: await readlink(from) });
      } else if (kind === "folder") {
        entries.push({ path: `${name}/${at}`, from, type: "folder" });
        await walk(at, rules, git);
      } else {
        const gitConfig = inGit && isGitConfig(at);
        if (gitConfig) {
          const text = await smallText(from);
          if (text !== undefined) {
            const found = withoutSignIns(text);
            signIns.addresses += found.addresses;
            signIns.headers += found.headers;
          }
        }
        entries.push({ path: `${name}/${at}`, from, type: "file", ...(gitConfig ? { gitConfig } : {}) });
        files += 1;
        bytes += about.size;
        if (bytes > limit) throw new FolderRefusal(`${wanted} is more than ${sizeWords(limit)} without what its .gitignore leaves out, which is more than a terminal takes. Pick a folder inside it, or leave more out in its .gitignore.`);
      }
    }
  };
  await walk("", rootRules, false);
  return { path: top, name, files, bytes, entries, ...(signIns.addresses + signIns.headers > 0 ? { signIns } : {}) };
}

/** A folder to copy, with its name under /workspace and whether its `.git/config` goes in with its sign-ins. */
export interface CopyOf {
  folder: ReadFolder;
  name: string;
  withSignIns: boolean;
}

/**
 * What went in, for telling later what's new and what changed: each file's path under
 * /workspace, its size, when it changed in seconds, and the start of its SHA-256. Without what's
 * in a `.git`, which the Files list leaves out too.
 */
export type Manifest = [path: string, size: number, mtime: number, sum?: string][];

const inGit = (at: string) => at.split("/").includes(".git");

/**
 * The archive that carries the copies into a container, written as it's read: each file read
 * again as it is now, and the total held to the limit once more. `manifest` is filled as the
 * files go in.
 */
export async function* copiesArchive(copies: readonly CopyOf[], manifest: Manifest, limit = COPIES_LIMIT_BYTES): AsyncGenerator<Buffer> {
  let total = 0;
  for (const { folder, name, withSignIns } of copies) {
    for (const entry of folder.entries) {
      const at = `${name}${entry.path.slice(folder.name.length)}`;
      if (entry.type === "folder") {
        const about = await lstat(entry.from).catch(() => undefined);
        if (about?.isDirectory()) yield tarHeader({ path: at, type: "folder", size: 0, runs: true, mtime: Math.floor(about.mtimeMs / 1000) });
        continue;
      }
      if (entry.type === "link") {
        const about = await lstat(entry.from).catch(() => undefined);
        yield tarHeader({ path: at, type: "link", size: 0, runs: false, mtime: about ? Math.floor(about.mtimeMs / 1000) : 0, linkTo: entry.linkTo ?? "" });
        continue;
      }
      const about = await lstat(entry.from).catch(() => undefined);
      // Gone since it was read, or no longer a file: it isn't copied.
      if (!about?.isFile()) continue;
      const mtime = Math.floor(about.mtimeMs / 1000);
      const runs = (about.mode & 0o111) !== 0;
      if (entry.gitConfig && !withSignIns) {
        const text = await smallText(entry.from);
        // One too big to read and clean may hold sign-ins: it's left out rather than copied as it is.
        if (text === undefined) continue;
        const bytes = Buffer.from(withoutSignIns(text).text, "utf8");
        total += bytes.length;
        yield Buffer.concat([tarHeader({ path: at, type: "file", size: bytes.length, runs, mtime }), bytes, tarPadding(bytes.length)]);
        continue;
      }
      const size = about.size;
      total += size;
      if (total > limit) throw new FolderRefusal(`The copies grew past ${sizeWords(limit)} while they went in, which is more than a terminal takes.`);
      yield tarHeader({ path: at, type: "file", size, runs, mtime });
      const handle = await open(entry.from, "r");
      const sum = createHash("sha256");
      try {
        let left = size;
        while (left > 0) {
          const piece = Buffer.alloc(Math.min(PIECE, left));
          const { bytesRead } = await handle.read(piece, 0, piece.length, null);
          // Shorter now than when it was looked at: the rest is zeros, so the archive stays whole.
          const sent = bytesRead === 0 ? Buffer.alloc(left) : bytesRead === piece.length ? piece : piece.subarray(0, bytesRead);
          sum.update(sent);
          left -= sent.length;
          yield sent;
        }
      } finally {
        await handle.close();
      }
      yield tarPadding(size);
      if (!inGit(at)) manifest.push([at, size, mtime, sum.digest("hex").slice(0, SHORT_SUM)]);
    }
  }
  yield tarEnd();
}

/** Names under /workspace for the folders, in their order: a second `shop` is `shop-2`. */
export function namesFor(folders: readonly Pick<ReadFolder, "name">[]): string[] {
  const taken = new Set<string>();
  return folders.map(({ name }) => {
    let candidate = name;
    for (let number = 2; taken.has(candidate.toLowerCase()); number++) candidate = `${name}-${number}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}
