/**
 * The skills folder's store (PLAN.md M29): the one thing that reads and writes `skills/` in the
 * data folder. It's mine to fill too, so it's read again at every ask: nothing is kept, and
 * nothing has to watch it.
 *
 * - A skill is asked for by its name and a file of it by its path inside that skill. Neither can
 *   lead out of the folder: a name is letters, digits and hyphens, and a path is checked after
 *   its links are followed, so a link to anything outside `skills/` is refused, a skill's own
 *   folder too (CLAUDE.md, hard rule 8: the rest of the data folder holds the keys).
 * - What's hidden isn't a skill's: a file or folder whose name starts with a dot is neither
 *   listed nor read. A skill that came by `git clone` has a `.git/config`, which can hold the
 *   token it was cloned with (hard rule 7).
 * - It writes a skill's SKILL.md and nothing else, one change at a time, through a file beside
 *   it and a rename, so it's never half written. It writes over none it can't read.
 * - The folder is made when the first skill is written, or when I open it.
 */
import { SKILL_FILE, SKILL_LIMITS, skillNameProblem, SkillsFolderError, type FoundSkill, type SkillsAccess, type SkillUpdate, type SkillText } from "@planner/core";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readSkillFile, writeSkillFile, type SkillFile } from "./file";

/** A file larger than this isn't read: instructions and what goes with them are text. */
const MOST_BYTES = 1_000_000;
/** How deep a skill's other files are looked for. */
const DEEPEST = 4;
/** What's hidden isn't a skill's: a name that starts with a dot. A `.git` can hold the token a skill was cloned with. */
const isHidden = (name: string) => name.startsWith(".");
/** Whether a path inside a skill goes through something hidden. */
const throughHidden = (within: string) => within.split(/[\\/]/).some((part) => isHidden(part) && part !== "." && part !== "..");

export interface SkillsStore extends SkillsAccess {
  /** The skills folder, for the page. */
  folder: string;
  /** The folder itself, made when there's none, so there's something to open. */
  create(): Promise<void>;
  /** A skill's SKILL.md, to open in an editor. Only of a skill that was found. */
  fileOf(name: string): Promise<string | undefined>;
  /** Takes a skill's folder away. Whether there was one. */
  remove(name: string): Promise<boolean>;
  /** Takes every skill away (Settings' Reset). */
  clear(): Promise<void>;
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function openSkillsStore(folder: string): SkillsStore {
  /** The file or folder at a path in the skills folder, with its links followed. Nothing when it isn't there or leads out. */
  async function inside(...parts: string[]): Promise<string | undefined> {
    try {
      const [root, real] = await Promise.all([realpath(folder), realpath(path.join(folder, ...parts))]);
      const within = path.relative(root, real);
      return within !== "" && within !== ".." && !within.startsWith(`..${path.sep}`) && !path.isAbsolute(within) ? real : undefined;
    } catch {
      return undefined;
    }
  }

  async function textOf(file: string): Promise<{ text: string } | { problem: string }> {
    try {
      const { size } = await stat(file);
      if (size > MOST_BYTES) return { problem: `it's ${Math.round(size / 1_000).toLocaleString("en-US")} kB, and at most ${MOST_BYTES / 1_000} kB is read` };
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file)) };
    } catch (error) {
      return { problem: error instanceof TypeError ? "it isn't text" : reasonOf(error) };
    }
  }

  /** A skill's other files, by their path in it with /, as the format writes them. Hidden ones are left out. */
  async function otherFiles(name: string): Promise<string[]> {
    const found: string[] = [];
    const look = async (within: string[], depth: number): Promise<void> => {
      const entries = await readdir(path.join(folder, name, ...within), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (found.length >= SKILL_LIMITS.files) return;
        if (isHidden(entry.name) || (within.length === 0 && entry.name === SKILL_FILE)) continue;
        // A link isn't followed here: what it names is read only when it stays inside.
        if (entry.isDirectory() && depth < DEEPEST) await look([...within, entry.name], depth + 1);
        else if (entry.isFile()) found.push([...within, entry.name].join("/"));
      }
    };
    await look([], 1);
    return found;
  }

  /** A skill's SKILL.md as it is: nothing when there's none. */
  async function skillFile(name: string): Promise<SkillFile | { problem: string } | undefined> {
    if (skillNameProblem(name)) return undefined;
    const there = await stat(path.join(folder, name, SKILL_FILE)).then(() => true, (error: unknown) => codeOf(error) !== "ENOENT" && codeOf(error) !== "ENOTDIR");
    if (!there) return undefined;
    const file = await inside(name, SKILL_FILE);
    if (!file) return { problem: "It's a link to somewhere outside the skills folder, which sluis doesn't follow. Copy the skill in instead." };
    const read = await textOf(file);
    return "problem" in read ? { problem: `Its SKILL.md can't be read: ${read.problem}.` } : readSkillFile(read.text);
  }

  /** A folder of the skills folder as the page and the agent hear of it. */
  async function found(name: string): Promise<FoundSkill> {
    const named = skillNameProblem(name);
    const read = named ? { problem: named } : ((await skillFile(name)) ?? { problem: "There's no SKILL.md in it." });
    const changedAt = (await stat(path.join(folder, name, SKILL_FILE)).catch(() => stat(path.join(folder, name))).catch(() => undefined))?.mtime ?? new Date(0);
    const bare = { name, files: named ? [] : await otherFiles(name), changedAt: changedAt.toISOString() };
    if ("problem" in read) return { ...bare, description: "", size: 0, problem: read.problem };
    return {
      ...bare,
      description: read.description,
      size: read.body.length,
      ...(read.name !== undefined && read.name !== name ? { note: `Its SKILL.md calls it ${read.name}. sluis goes by its folder's name.` } : {}),
    };
  }

  // One change at a time, so one tried on a skill's words is written on those words.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work);
    last = next.catch(() => undefined);
    return next;
  };

  async function write(name: string, next: SkillText, before: SkillFile | undefined): Promise<void> {
    const at = path.join(folder, name);
    try {
      await mkdir(at, { recursive: true });
      // Where it really is: a folder that's a link out of here was refused when it was read, and this looks again.
      const real = await inside(name);
      if (!real) throw new Error("that folder is a link to somewhere outside the skills folder");
      const file = path.join(real, SKILL_FILE);
      await writeFile(`${file}.new`, writeSkillFile(name, next, before));
      await rename(`${file}.new`, file);
    } catch (error) {
      throw new SkillsFolderError(`The skill ${name} couldn't be written: ${reasonOf(error)}. The skills folder is ${folder}.`, { cause: error });
    }
  }

  return {
    folder,
    async list() {
      const entries = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
        if (codeOf(error) === "ENOENT") return [];
        throw new SkillsFolderError(`The skills folder can't be read: ${reasonOf(error)}. It's ${folder}.`, { cause: error });
      });
      const folders = entries.filter((entry) => !isHidden(entry.name) && (entry.isDirectory() || entry.isSymbolicLink())).map((entry) => entry.name);
      return Promise.all(folders.sort((a, b) => a.localeCompare(b)).map(found));
    },
    async read(name, file) {
      const skill = await skillFile(name);
      if (!skill) return { problem: `There's no skill ${name}.` };
      if ("problem" in skill) return { problem: `The skill ${name} can't be used. ${skill.problem}` };
      if (file === undefined || file === SKILL_FILE) return { text: skill.body };
      // Its own files alone: not another skill's, whatever the path says. And none that's hidden, by the path asked for or by where a link leads.
      const [own, real] = await Promise.all([inside(name), inside(name, file)]);
      if (!own || !real || !real.startsWith(`${own}${path.sep}`) || throughHidden(file) || throughHidden(path.relative(own, real)) || !(await stat(real)).isFile()) return { problem: `The skill ${name} has no file ${file}.` };
      const read = await textOf(real);
      return "problem" in read ? { problem: `${file} of the skill ${name} can't be read: ${read.problem}.` } : read;
    },
    change<T>(name: string, work: (current: SkillText | null) => Promise<SkillUpdate<T>> | SkillUpdate<T>) {
      return inTurn(async () => {
        const before = await skillFile(name);
        if (before && "problem" in before) throw new SkillsFolderError(`The skill ${name} can't be changed. ${before.problem}`);
        const { next, done } = await work(before ? { description: before.description, body: before.body } : null);
        if (next) await write(name, next, before);
        return done();
      });
    },
    async create() {
      await mkdir(folder, { recursive: true });
    },
    async fileOf(name) {
      return skillNameProblem(name) ? undefined : inside(name, SKILL_FILE);
    },
    remove(name) {
      return inTurn(async () => {
        // By its name in the list: one whose name a skill can't have is removed too. A link goes, not what it names.
        const entries = await readdir(folder).catch((): string[] => []);
        if (!entries.includes(name) || isHidden(name)) return false;
        await rm(path.join(folder, name), { recursive: true, force: true });
        return true;
      });
    },
    clear() {
      return inTurn(() => rm(folder, { recursive: true, force: true }));
    },
  };
}
