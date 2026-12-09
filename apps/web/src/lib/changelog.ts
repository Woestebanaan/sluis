/**
 * What's new (PLAN.md M27, step 9d): the entries of CHANGELOG.md, at the repository's root, which
 * the web build carries (components/whats-new.tsx loads it). An entry is a `## 0.57.0` heading,
 * with anything after the version (a date) left to the heading, and the plain words under it;
 * `## Unreleased` is what's waiting for the next tag, and isn't shown.
 */

export interface ChangelogEntry {
  version: string;
  /** The heading after the version, such as the day it was released. */
  after: string;
  /** The entry's text, in Markdown. */
  body: string;
}

/** The entries, as the file has them: newest first. */
export function changelogEntries(text: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let entry: ChangelogEntry | undefined;
  let lines: string[] = [];
  const close = () => {
    if (entry) entries.push({ ...entry, body: lines.join("\n").trim() });
    entry = undefined;
    lines = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\b(.*)$/.exec(line);
    if (heading) {
      close();
      entry = { version: heading[1]!, after: heading[2]!.replace(/^[\s—–:-]+/, "").trim(), body: "" };
    } else if (/^#{1,2}\s/.test(line)) {
      // Another heading of that rank or above (Unreleased, the title) ends the entry without starting one.
      close();
    } else if (entry) {
      lines.push(line);
    }
  }
  close();
  return entries;
}

/** Below 0 when `a` is older than `b`, 0 when they're the same version, above when newer. A version with `-…` comes before the same one without. */
export function compareVersions(a: string, b: string): number {
  const [aCore = "", aPre] = a.replace(/^v/, "").split("-", 2);
  const [bCore = "", bPre] = b.replace(/^v/, "").split("-", 2);
  const aParts = aCore.split(".").map(Number);
  const bParts = bCore.split(".").map(Number);
  for (let index = 0; index < Math.max(aParts.length, bParts.length); index += 1) {
    const difference = (aParts[index] ?? 0) - (bParts[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (aPre === bPre) return 0;
  if (aPre === undefined) return 1;
  if (bPre === undefined) return -1;
  return aPre < bPre ? -1 : 1;
}

/** The entries newer than `from` up to `to`, newest first: what a start of `to` after `from` shows. */
export function entriesBetween(entries: readonly ChangelogEntry[], from: string, to: string): ChangelogEntry[] {
  return entries.filter((entry) => compareVersions(entry.version, from) > 0 && compareVersions(entry.version, to) <= 0).sort((a, b) => compareVersions(b.version, a.version));
}

/** The entry of `version`, or of the newest before it: what What's new shows when I ask for it. */
export function entryFor(entries: readonly ChangelogEntry[], version: string): ChangelogEntry | undefined {
  return [...entries].sort((a, b) => compareVersions(b.version, a.version)).find((entry) => compareVersions(entry.version, version) <= 0);
}
