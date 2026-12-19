/**
 * Tar, written and read by hand (PLAN.md M31, "What a container gets" and "How the work comes
 * home"): the copies of my folders go into a container as an archive sluis writes, and what
 * comes out of one is read entry by entry and written again, so nothing a container names or
 * sizes reaches a download unchecked.
 *
 * Written: plain ustar blocks, a long name as GNU tar writes it (an entry of type L before the
 * one it names), which busybox's tar, GNU tar and bsdtar all read. Everything belongs to root,
 * who is the container's user. Read: the same, and the extended headers GNU tar and bsdtar
 * write (pax, types x and g), where a name or a size can be.
 *
 * Bytes in and bytes out: no file is opened here and nothing is held but one entry's header.
 */

const BLOCK = 512;
/** The longest name or link this reads from a container: more is not a path. */
const MOST_NAME_BYTES = 4096;
/** The most an extended header may be, which holds a name and little else. */
const MOST_EXTRA_BYTES = 64 * 1024;

type TarEntryType = "file" | "folder" | "link";

export interface TarEntry {
  /** Its path in the archive, with `/` between its parts and none at its start. */
  path: string;
  type: TarEntryType;
  /** A file's bytes. Nothing for a folder or a link. */
  size: number;
  /** Whether it may be run: all a container needs of a file's rights. */
  runs: boolean;
  /** When it was last changed, in seconds since 1970. */
  mtime: number;
  /** Where a link points, as it was written. */
  linkTo?: string;
}

/** The bytes after a file's own that fill its last block. */
export const tarPadding = (size: number): Buffer => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
/** What ends an archive: two empty blocks. */
export const tarEnd = (): Buffer => Buffer.alloc(BLOCK * 2);

function octal(value: number, length: number): string {
  return Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, "0").slice(-(length - 1)) + "\0";
}

/** The most a header's size holds in octal: 8 GB less a byte. */
const MOST_IN_OCTAL = 8 ** 11 - 1;
/** A size in a header: in octal, or past 8 GB as a binary number marked by the first bit, as GNU tar writes it. */
function sizeField(size: number): Buffer {
  if (size <= MOST_IN_OCTAL) return Buffer.from(octal(size, 12), "latin1");
  const field = Buffer.alloc(12);
  field[0] = 0x80;
  field.writeBigUInt64BE(BigInt(Math.floor(size)), 4);
  return field;
}

function block(name: Buffer, type: string, size: number, mode: number, mtime: number, linkTo: Buffer): Buffer {
  const header = Buffer.alloc(BLOCK);
  name.copy(header, 0, 0, Math.min(name.length, 100));
  header.write(octal(mode, 8), 100, "latin1");
  header.write(octal(0, 8), 108, "latin1");
  header.write(octal(0, 8), 116, "latin1");
  sizeField(size).copy(header, 124);
  header.write(octal(mtime, 12), 136, "latin1");
  header.fill(" ", 148, 156);
  header.write(type, 156, "latin1");
  linkTo.copy(header, 157, 0, Math.min(linkTo.length, 100));
  header.write("ustar\0" + "00", 257, "latin1");
  header.write("root", 265, "latin1");
  header.write("root", 297, "latin1");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  return header;
}

/** A name too long for a header's own field, as an entry before the one it names. */
function longName(type: "L" | "K", name: Buffer): Buffer {
  const content = Buffer.concat([name, Buffer.from([0])]);
  return Buffer.concat([block(Buffer.from("././@LongLink"), type, content.length, 0o644, 0, Buffer.alloc(0)), content, tarPadding(content.length)]);
}

/** An entry's header. A file's bytes follow it, and then `tarPadding` of its size. */
export function tarHeader(entry: TarEntry): Buffer {
  const name = Buffer.from(entry.type === "folder" && !entry.path.endsWith("/") ? `${entry.path}/` : entry.path, "utf8");
  const linkTo = Buffer.from(entry.linkTo ?? "", "utf8");
  const parts: Buffer[] = [];
  if (linkTo.length > 100) parts.push(longName("K", linkTo));
  if (name.length > 100) parts.push(longName("L", name));
  const type = entry.type === "file" ? "0" : entry.type === "folder" ? "5" : "2";
  const mode = entry.type === "link" ? 0o777 : entry.type === "folder" || entry.runs ? 0o755 : 0o644;
  parts.push(block(name, type, entry.type === "file" ? entry.size : 0, mode, entry.mtime, linkTo));
  return Buffer.concat(parts);
}

/** Why an archive from a container can't be read. Said in plain words, and never with what was in it. */
export class TarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TarError";
  }
}

/** What reads an archive's entries as they come. */
interface TarSink {
  /**
   * An entry begins. Answer true to be given its bytes (`data`, then `done`); false passes it
   * over. An entry that is no file, folder or link (a device, a pipe, a hard link) is never
   * offered: `other` counts it.
   */
  entry(entry: TarEntry): boolean;
  data(chunk: Buffer): void;
  /** The entry that was taken is whole. */
  done(): void;
  /** An entry of a kind that's passed over, by its path. */
  other?(path: string): void;
}

const text = (field: Buffer): string => {
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString("utf8");
};

function numberIn(field: Buffer): number {
  // GNU tar writes a size that doesn't fit in octal as a binary number, marked by the first bit.
  if (field[0] !== undefined && (field[0] & 0x80) !== 0) {
    let value = 0;
    for (let index = 1; index < field.length; index++) value = value * 256 + (field[index] ?? 0);
    return value;
  }
  const digits = text(field).trim();
  if (digits === "") return 0;
  if (!/^[0-7]+$/.test(digits)) throw new TarError("What the container sent isn't an archive sluis can read: a number in it isn't one.");
  return parseInt(digits, 8);
}

/** The `key=value` lines of an extended header: each begins with its own length. */
function extended(content: Buffer): Map<string, string> {
  const found = new Map<string, string>();
  let at = 0;
  while (at < content.length) {
    const space = content.indexOf(0x20, at);
    if (space === -1) break;
    const length = Number(content.subarray(at, space).toString("latin1"));
    if (!Number.isInteger(length) || length <= 0 || at + length > content.length) break;
    const line = content.subarray(space + 1, at + length - 1).toString("utf8");
    const equals = line.indexOf("=");
    if (equals > 0) found.set(line.slice(0, equals), line.slice(equals + 1));
    at += length;
  }
  return found;
}

/**
 * Reads an archive as its bytes come, in pieces of any size. `write` takes the next piece;
 * `finish` says the stream is over, and throws when the archive was cut short. A sink that
 * throws stops the reading.
 */
export function readTar(sink: TarSink): { write(chunk: Buffer): void; finish(): void } {
  let waiting: Buffer[] = [];
  let waitingBytes = 0;
  /** What the bytes coming next are: a header, an entry's own bytes, the fill after them, or what a long name or an extended header holds. */
  let state: "header" | "data" | "padding" | "extra" | "ended" = "header";
  let left = 0;
  let padding = 0;
  let taking = false;
  let extraKind: "L" | "K" | "x" | "g" = "x";
  let extra: Buffer[] = [];
  /** What the entries before the next one said about it. */
  let next: { path?: string; linkTo?: string; size?: number } = {};
  let empties = 0;

  const ended = (): boolean => state === "ended";
  const take = (bytes: number): Buffer => {
    const all = waiting.length === 1 ? (waiting[0] as Buffer) : Buffer.concat(waiting);
    const taken = all.subarray(0, bytes);
    const rest = all.subarray(bytes);
    waiting = rest.length > 0 ? [rest] : [];
    waitingBytes = rest.length;
    return taken;
  };

  const header = (bytes: Buffer) => {
    if (bytes.every((byte) => byte === 0)) {
      empties += 1;
      if (empties >= 2) state = "ended";
      return;
    }
    empties = 0;
    let sum = 0;
    for (let index = 0; index < BLOCK; index++) sum += index >= 148 && index < 156 ? 0x20 : (bytes[index] ?? 0);
    if (sum !== numberIn(bytes.subarray(148, 156))) throw new TarError("What the container sent isn't an archive sluis can read. Its image's tar may write a kind sluis doesn't know.");
    const type = String.fromCharCode(bytes[156] ?? 0);
    const size = numberIn(bytes.subarray(124, 136));
    if (type === "L" || type === "K" || type === "x" || type === "g") {
      if (size > MOST_EXTRA_BYTES) throw new TarError("What the container sent has a name longer than any path. sluis stopped reading it.");
      extraKind = type;
      extra = [];
      left = size;
      padding = (BLOCK - (size % BLOCK)) % BLOCK;
      state = size > 0 ? "extra" : padding > 0 ? "padding" : "header";
      return;
    }
    const prefix = text(bytes.subarray(257, 262)) === "ustar" ? text(bytes.subarray(345, 500)) : "";
    const named = text(bytes.subarray(0, 100));
    const path = next.path ?? (prefix ? `${prefix}/${named}` : named);
    const linkTo = next.linkTo ?? text(bytes.subarray(157, 257));
    const entrySize = next.size ?? size;
    next = {};
    if (Buffer.byteLength(path) > MOST_NAME_BYTES || Buffer.byteLength(linkTo) > MOST_NAME_BYTES) throw new TarError("What the container sent has a name longer than any path. sluis stopped reading it.");
    const kind: TarEntryType | undefined = type === "0" || type === "\0" || type === "7" ? "file" : type === "5" ? "folder" : type === "2" ? "link" : undefined;
    // Only a file has bytes of its own after its header, and a kind this doesn't know is read as one, as tar itself does.
    // A folder, a link, a hard link, a device and a pipe have none, whatever size they say.
    left = kind === "file" || (kind === undefined && !["1", "3", "4", "6"].includes(type)) ? entrySize : 0;
    padding = (BLOCK - (left % BLOCK)) % BLOCK;
    if (kind === undefined) {
      sink.other?.(path);
      taking = false;
    } else {
      taking = sink.entry({
        path,
        type: kind,
        size: kind === "file" ? entrySize : 0,
        runs: kind !== "link" && (numberIn(bytes.subarray(100, 108)) & 0o111) !== 0,
        mtime: numberIn(bytes.subarray(136, 148)),
        ...(kind === "link" ? { linkTo } : {}),
      });
    }
    if (left > 0) state = "data";
    else {
      if (taking) sink.done();
      state = padding > 0 ? "padding" : "header";
    }
  };

  const extraDone = () => {
    const content = Buffer.concat(extra);
    extra = [];
    if (extraKind === "L") next.path = text(content);
    else if (extraKind === "K") next.linkTo = text(content);
    else if (extraKind === "x") {
      const lines = extended(content);
      const path = lines.get("path");
      const linkTo = lines.get("linkpath");
      const size = lines.get("size");
      if (path !== undefined) next.path = path;
      if (linkTo !== undefined) next.linkTo = linkTo;
      if (size !== undefined && /^\d+$/.test(size)) next.size = Number(size);
    }
  };

  return {
    write: (chunk) => {
      if (state === "ended" || chunk.length === 0) return;
      waiting.push(chunk);
      waitingBytes += chunk.length;
      for (;;) {
        // Read through a function: a header just taken in may have been the archive's end.
        if (ended()) {
          waiting = [];
          waitingBytes = 0;
          return;
        }
        if (state === "header") {
          if (waitingBytes < BLOCK) return;
          header(take(BLOCK));
        } else if (state === "data" || state === "extra") {
          if (waitingBytes === 0) return;
          const bytes = take(Math.min(left, waitingBytes));
          left -= bytes.length;
          if (state === "extra") extra.push(bytes);
          else if (taking) sink.data(bytes);
          if (left > 0) return;
          if (state === "extra") extraDone();
          else if (taking) sink.done();
          state = padding > 0 ? "padding" : "header";
        } else {
          if (waitingBytes === 0) return;
          padding -= take(Math.min(padding, waitingBytes)).length;
          if (padding > 0) return;
          state = "header";
        }
      }
    },
    finish: () => {
      // busybox's tar ends an archive with its two empty blocks; one that stops between two entries is whole too.
      if (state === "ended" || (state === "header" && waitingBytes === 0)) return;
      throw new TarError("The archive from the container was cut short: the connection to its cluster broke, or its tar stopped. Try again.");
    },
  };
}

/**
 * A path from a container, as one that's safe in an archive I unpack on this machine: with `/`
 * between its parts, none at its start, and no part that climbs out. Nothing when it isn't one:
 * a path that's empty, climbs, or holds a character a name can't. A `\` or a drive at its start
 * is refused too: on Windows, an unpacking program may read them as a way out of the folder.
 */
export function pathInside(path: string): string | undefined {
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.some((part) => part === "..")) return undefined;
  if (path.includes("\\") || /^[A-Za-z]:/.test(parts[0] ?? "")) return undefined;
  const joined = parts.join("/");
  const control = (character: string) => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f;
  if ([...joined].some(control) || Buffer.byteLength(joined) > MOST_NAME_BYTES) return undefined;
  return joined;
}

/** Whether a link, at `path` in an archive, points at something inside that archive: not above its top, and not by a whole path. */
export function linkStaysInside(path: string, linkTo: string): boolean {
  if (linkTo === "" || linkTo.startsWith("/") || /^[A-Za-z]:[\\/]/.test(linkTo) || linkTo.includes("\\") || linkTo.includes("\0")) return false;
  const at = path.split("/").slice(0, -1);
  for (const part of linkTo.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (at.length === 0) return false;
      at.pop();
    } else at.push(part);
  }
  return true;
}
