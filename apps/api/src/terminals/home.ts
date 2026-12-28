/**
 * A terminal's files written back into the folders of mine they were copied from: Update
 * originals in Files (PLAN.md M31, "How the work comes home"; CLAUDE.md, hard rule 9). Only on
 * my click in the app's own window, after the page showed each file, where it goes, and which of
 * mine changed since the start; nothing else of sluis writes here, and no agent reaches it.
 *
 * A file goes home only from under a folder that was copied in, to the same place in that
 * folder, and never into or out of a `.git`. Each folder on its way must be a folder and not a
 * link, and what it replaces must be a file: a link could lead the write anywhere. A file is
 * written beside its place first and then put in it whole, so a write cut short leaves mine as
 * it was. Nothing of mine is deleted, and nothing is kept of what's replaced (decided 2026-12-15).
 */
import { errorText } from "@planner/core";
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, realpath, rename, rm, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { pathInside, readTar, TarError } from "@planner/clusters";
import type { CopiedFolder, HomeLook, HomeResult } from "@planner/core";
import type { Manifest } from "./folders";

type Look = HomeLook["files"][number];

/** Where a file under /workspace goes home to: its folder of mine, and its place in that folder. */
export function homeOf(folders: readonly CopiedFolder[], at: string): { root: string; parts: string[] } | { why: string } {
  const inside = pathInside(at);
  if (!inside) return { why: "Its name isn't one sluis writes in a folder of yours." };
  const [top, ...parts] = inside.split("/");
  const folder = folders.find((one) => one.name === top);
  if (!folder || parts.length === 0) return { why: "It isn't in a folder that was copied in, so it has no original. Download it instead." };
  if (parts.includes(".git")) return { why: "It's in a .git, which Update originals never writes." };
  return { root: folder.path, parts };
}

/** What's at a file's place in my folder now, held against what went in: whether it can be written, and over what. */
export async function lookHere(root: string, parts: readonly string[], went: { size: number; mtime: number } | undefined): Promise<Pick<Look, "to" | "state" | "here" | "why">> {
  const top = await realpath(root).catch(() => undefined);
  if (!top || !(await lstat(top)).isDirectory()) return { state: "not", why: `The folder ${root} isn't there any more.` };
  let at = top;
  for (const part of parts.slice(0, -1)) {
    at = path.join(at, part);
    const about = await lstat(at).catch(() => undefined);
    if (!about) break;
    if (!about.isDirectory() || about.isSymbolicLink()) return { state: "not", why: `${path.relative(top, at)} is ${about.isSymbolicLink() ? "a link" : "a file"} in your folder, and sluis doesn't write through it.` };
  }
  const to = path.join(top, ...parts);
  const about = await lstat(to).catch(() => undefined);
  if (about && !about.isFile()) return { to, state: "not", why: `In your folder it's ${about.isSymbolicLink() ? "a link" : "a folder"}, not a file.` };
  if (!went) return about ? { to, state: "yours", here: "made" } : { to, state: "made" };
  if (!about) return { to, state: "yours", here: "removed" };
  const same = about.size === went.size && Math.floor(about.mtimeMs / 1000) === went.mtime;
  return same ? { to, state: "replaces" } : { to, state: "yours", here: "changed" };
}

/**
 * Each ticked file, with where it goes home and what's there: only files the container has that
 * are new or changed since the start go; one as it went in stays, since writing it would undo
 * what changed in my folder since.
 */
export async function homeLook(folders: readonly CopiedFolder[], manifest: Manifest, listed: ReadonlyMap<string, "new" | "changed" | "same">, paths: readonly string[]): Promise<Look[]> {
  const went = new Map(manifest.map(([at, size, mtime]) => [at, { size, mtime }]));
  const looks: Look[] = [];
  for (const wanted of new Set(paths)) {
    const at = pathInside(wanted) ?? wanted;
    // Where it would go first: the list leaves a .git out, and that's not why one doesn't go.
    const home = homeOf(folders, at);
    if ("why" in home) {
      looks.push({ path: at, state: "not", why: home.why });
      continue;
    }
    const mark = listed.get(at);
    if (!mark) {
      looks.push({ path: at, state: "not", why: "The container doesn't have it now." });
      continue;
    }
    if (mark === "same") {
      looks.push({ path: at, state: "not", why: "It's as it went in." });
      continue;
    }
    looks.push({ path: at, ...(await lookHere(home.root, home.parts, went.get(at))) });
  }
  return looks.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * Takes what a container's tar wrote of the files that go home, piece by piece, and writes each
 * file to its place: beside it first, then in it whole. `again` looks once more just before a
 * file is written, and says why not when what's there now isn't what I said yes to.
 */
export function homeWriter(going: ReadonlyMap<string, string>, again: (at: string) => Promise<string | undefined>, limit: number) {
  type Step = { kind: "open"; at: string; runs: boolean } | { kind: "data"; chunk: Buffer } | { kind: "done" };
  const steps: Step[] = [];
  const written: HomeResult["written"] = [];
  const skipped: HomeResult["skipped"] = [];
  const seen = new Set<string>();
  let total = 0;
  let now: { at: string; to: string; temp?: string; handle?: FileHandle; mode?: number } | undefined;

  const reader = readTar({
    entry: (entry) => {
      const at = pathInside(entry.path);
      if (!at || entry.type !== "file" || !going.has(at) || seen.has(at)) return false;
      seen.add(at);
      total += entry.size;
      if (total > limit) throw new TarError(`What's ticked is more than ${limit / 1_000_000_000} GB, which is more than Update originals takes at once. Tick fewer files.`);
      steps.push({ kind: "open", at, runs: entry.runs });
      return true;
    },
    data: (chunk) => void steps.push({ kind: "data", chunk }),
    done: () => void steps.push({ kind: "done" }),
    other: () => undefined,
  });

  const drop = async (why: string) => {
    if (!now) return;
    skipped.push({ path: now.at, why });
    await now.handle?.close().catch(() => undefined);
    if (now.temp) await rm(now.temp, { force: true });
    now = { at: now.at, to: now.to };
  };

  const step = async (next: Step) => {
    if (next.kind === "open") {
      const to = going.get(next.at) as string;
      now = { at: next.at, to };
      const why = await again(next.at);
      if (why) return void skipped.push({ path: next.at, why });
      try {
        await mkdir(path.dirname(to), { recursive: true });
        const before = await lstat(to).catch(() => undefined);
        const temp = path.join(path.dirname(to), `.${path.basename(to)}.sluis-${randomUUID().slice(0, 8)}`);
        now = { at: next.at, to, temp, handle: await open(temp, "wx", 0o600), mode: before ? before.mode & 0o777 : next.runs ? 0o755 : 0o644 };
      } catch (error) {
        skipped.push({ path: next.at, why: writeWhy(error) });
      }
      return;
    }
    if (!now?.handle) return;
    try {
      if (next.kind === "data") {
        await now.handle.write(next.chunk);
        return;
      }
      await now.handle.close();
      await chmod(now.temp as string, now.mode ?? 0o644);
      await rename(now.temp as string, now.to);
      written.push({ path: now.at, to: now.to });
      now = undefined;
    } catch (error) {
      await drop(writeWhy(error));
    }
  };

  const flush = async () => {
    while (steps.length > 0) await step(steps.shift() as Step);
  };

  return {
    take: async (piece: Buffer) => {
      reader.write(piece);
      await flush();
    },
    finish: async (said?: string): Promise<HomeResult> => {
      reader.finish();
      await flush();
      for (const at of going.keys()) if (!seen.has(at)) skipped.push({ path: at, why: `The container didn't send it${said ? `: ${said.split("\n")[0]}` : "."}` });
      return { written, skipped };
    },
    /** A write cut short: the file on its way is left out, and mine stays as it was. */
    abort: async () => {
      if (now?.handle) await drop("The write was cut short; your file is as it was.");
      for (const at of going.keys()) if (!seen.has(at)) skipped.push({ path: at, why: "The write was cut short before it came to this file." });
      return { written, skipped };
    },
  };
}

/** Why a file couldn't be written, in plain words. */
function writeWhy(error: unknown): string {
  const code = (error as { code?: string }).code;
  if (code === "EACCES" || code === "EPERM") return "sluis may not write there.";
  if (code === "ENOSPC") return "The disk is full.";
  if (code === "ENOTDIR") return "A file is in the way of its folder.";
  return `It couldn't be written: ${errorText(error)}`;
}
