/**
 * A terminal's files on their way home (PLAN.md M31, "How the work comes home"): which of the
 * files under its /workspace are new, changed or as they went in, and the archive a download
 * gets, written again by sluis from what the container's tar wrote.
 *
 * What comes out of a container is other people's text: its names, sizes and links are its
 * program's to make up. So a name goes into a download only when it stays where it is, a link
 * only when it points inside the archive, and nothing but files, folders and links; what's left
 * out is listed in a note in the archive. A download is held to 2 GB.
 */
import { linkStaysInside, pathInside, readTar, tarEnd, tarHeader, tarPadding, TarError, type WorkspaceFile } from "@planner/clusters";
import type { TerminalFiles } from "@planner/core";
import type { Manifest } from "./folders";

/** The most a download may be. */
export const DOWNLOAD_LIMIT_BYTES = 2 * 1000 * 1000 * 1000;
/** The note a download carries when something was left out of it. */
export const LEFT_OUT_NOTE = "sluis-left-out.txt";

/**
 * Each file marked against what went in. A file whose size and time are as they went in is the
 * same; one whose size differs changed; one with only its time changed is one `check` names,
 * to be told apart by its checksum (`settle`).
 */
export function marksOf(manifest: Manifest, listed: readonly WorkspaceFile[], more: boolean): { files: TerminalFiles["files"]; removed: string[]; check: string[] } {
  const went = new Map(manifest.map(([path, size, mtime, sum]) => [path, { size, mtime, sum }]));
  const check: string[] = [];
  const files = listed.map((file) => {
    const before = went.get(file.path);
    went.delete(file.path);
    if (!before) return { ...file, mark: "new" as const };
    if (before.size !== file.size) return { ...file, mark: "changed" as const };
    if (before.mtime === file.mtime) return { ...file, mark: "same" as const };
    if (before.sum) check.push(file.path);
    return { ...file, mark: "changed" as const };
  });
  // A list cut short can't tell what's gone.
  return { files, removed: more ? [] : [...went.keys()].sort(), check };
}

/** The files `check` named, marked same when their checksum is the one they went in with. */
export function settle(files: TerminalFiles["files"], manifest: Manifest, sums: ReadonlyMap<string, string>): TerminalFiles["files"] {
  const went = new Map(manifest.map(([path, , , sum]) => [path, sum]));
  return files.map((file) => {
    const sum = sums.get(file.path);
    const before = went.get(file.path);
    return file.mark === "changed" && sum && before && sum.startsWith(before) ? { ...file, mark: "same" as const } : file;
  });
}

/**
 * Takes what a container's tar wrote, piece by piece, and passes on an archive sluis wrote: the
 * same files, folders and links, under names that stay where they are, and the note of what was
 * left out at its end. Throws a TarError when it grows past the limit.
 */
export function rewriter(write: (piece: Buffer) => Promise<void>, limit = DOWNLOAD_LIMIT_BYTES): { take(piece: Buffer): Promise<void>; finish(said?: string): Promise<void> } {
  const out: Buffer[] = [];
  const leftOut: string[] = [];
  let total = 0;
  /** The size of the file whose bytes are on their way: its fill to a whole block comes after them. */
  let size = 0;
  const reader = readTar({
    entry: (entry) => {
      const at = pathInside(entry.path);
      // The archive's own top, which tar writes as `./`.
      if (!at && entry.path.split("/").every((part) => part === "" || part === ".")) return false;
      if (!at) {
        leftOut.push(`${JSON.stringify(entry.path.slice(0, 300))}: a name that climbs out of its folder, holds a control character or a backslash, or starts with a drive.`);
        return false;
      }
      if (at === LEFT_OUT_NOTE) {
        leftOut.push(`${at}: the container's own file of this name; this note is in its place.`);
        return false;
      }
      if (entry.type === "link" && !linkStaysInside(at, entry.linkTo ?? "")) {
        leftOut.push(`${at}: a link to ${JSON.stringify((entry.linkTo ?? "").slice(0, 300))}, which is outside what's downloaded.`);
        return false;
      }
      total += entry.size;
      if (total > limit) throw new TarError(`What the terminal has is more than ${limit / 1_000_000_000} GB, which is more than a download takes. Download what changed, or one file at a time.`);
      out.push(tarHeader({ ...entry, path: at }));
      size = entry.size;
      return entry.type === "file";
    },
    data: (chunk) => void out.push(chunk),
    done: () => void out.push(tarPadding(size)),
    other: (path) => void leftOut.push(`${JSON.stringify(path.slice(0, 300))}: not a file, a folder or a link.`),
  });
  const flush = async () => {
    while (out.length > 0) await write(out.shift() as Buffer);
  };
  return {
    take: async (piece) => {
      reader.write(piece);
      await flush();
    },
    finish: async (said) => {
      reader.finish();
      if (said) leftOut.push(`The container's tar said: ${said}`);
      if (leftOut.length > 0) {
        const note = Buffer.from(`sluis left these out of this download (PLAN.md M31, "How the work comes home"):\n\n${leftOut.map((line) => `- ${line}`).join("\n")}\n`, "utf8");
        out.push(tarHeader({ path: LEFT_OUT_NOTE, type: "file", size: note.length, runs: false, mtime: Math.floor(Date.now() / 1000) }), note, tarPadding(note.length));
      }
      out.push(tarEnd());
      await flush();
    },
  };
}
