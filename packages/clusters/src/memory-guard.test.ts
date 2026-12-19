/**
 * The guard on a terminal's memory (memory-guard.ts): its lines run here by `sh`, on folders made
 * to look like a container's /proc and its kernel's counts, with `kill` writing down what it was
 * asked. That it holds in a real container is in docs/notes/terminals.md.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endedForMemoryOf, endedForMemoryWords, MEMORY_GUARD, SAY_ENDED_FOR_MEMORY } from "./memory-guard";

const MB = 1024 * 1024;
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface Program {
  pid: number;
  group: number;
  name: string;
  mb: number;
}

/** One look of the guard's at a container: what it ended, and what it wrote down. */
function look({ limit = `${1024 * MB}`, used, files = 0, programs }: { limit?: string; used: number; files?: number; programs: readonly Program[] }) {
  const root = mkdtempSync(path.join(tmpdir(), "memory-guard-"));
  folders.push(root);
  for (const folder of ["cgroup", "proc", "sluis"]) mkdirSync(path.join(root, folder));
  writeFileSync(path.join(root, "cgroup/memory.max"), `${limit}\n`);
  writeFileSync(path.join(root, "cgroup/memory.current"), `${used * MB}\n`);
  writeFileSync(path.join(root, "cgroup/memory.stat"), `anon ${(used - files) * MB}\nfile ${files * MB}\ninactive_file ${(files / 2) * MB}\nactive_file ${(files / 2) * MB}\nslab_reclaimable 0\n`);
  for (const { pid, group, name, mb } of programs) {
    mkdirSync(path.join(root, "proc", String(pid)));
    writeFileSync(path.join(root, "proc", String(pid), "stat"), `${pid} (${name}) S 1 ${group} ${group} 0 -1 4194560 1 0 0 0 1 1 0 0 20 0 1 0 100 1000000 ${(mb * MB) / 4096} 18446744073709551615 1 1\n`);
  }
  const script = MEMORY_GUARD.replaceAll("/sys/fs/cgroup", `${root}/cgroup`).replaceAll("/proc", `${root}/proc`).replaceAll("/sluis", `${root}/sluis`).replace(/guard 2>\/dev\/null &$/, "guard");
  // Time passes once: the second wait ends the loop, as the container's end would.
  const ran = spawnSync("sh", ["-c", `n=0; sleep() { n=$((n + 1)); [ "$n" -le 1 ]; }; getconf() { echo 4096; }; kill() { echo "$@" >> "${root}/killed"; }\n${script}`], { encoding: "utf8" });
  const text = (at: string) => (existsSync(path.join(root, at)) ? readFileSync(path.join(root, at), "utf8").trim() : "");
  return { killed: text("killed"), wrote: text("sluis/ended-for-memory"), errors: ran.stderr };
}

/** sluis's lines, and a harness started in their group. */
const HARNESS: Program[] = [
  { pid: 1, group: 1, name: "sh", mb: 1 },
  { pid: 20, group: 1, name: "node", mb: 300 },
];

describe("the guard on a terminal's memory", () => {
  it("ends nothing while there's room, nor for the files the kernel keeps copies of", () => {
    const command = { pid: 40, group: 40, name: "python3", mb: 400 };
    expect(look({ used: 700, programs: [...HARNESS, command] })).toEqual({ killed: "", wrote: "", errors: "" });
    expect(look({ used: 1000, files: 300, programs: [...HARNESS, command] }).killed).toBe("");
  });

  it("ends the command that uses the most with all it started, though the harness is bigger than each of them", () => {
    const { killed, wrote, errors } = look({
      used: 980,
      programs: [...HARNESS, { pid: 40, group: 40, name: "npm", mb: 60 }, { pid: 41, group: 40, name: "jest worker", mb: 200 }, { pid: 42, group: 40, name: "jest worker", mb: 210 }, { pid: 50, group: 50, name: "tsserver", mb: 150 }],
    });
    expect([killed, errors]).toEqual(["-KILL -40", ""]);
    expect(endedForMemoryOf(wrote)).toMatchObject({ name: "jest worker", mb: 470 });
  });

  it("ends the biggest program of the harness's own group when no command has a tenth of the limit, and never sluis's lines", () => {
    const small = { pid: 60, group: 60, name: "git", mb: 50 };
    expect(look({ used: 980, programs: [...HARNESS, { pid: 21, group: 1, name: "python3", mb: 600 }, small] }).killed).toBe("-KILL 21");
    expect(look({ used: 980, programs: [{ pid: 1, group: 1, name: "sh", mb: 900 }, { pid: 20, group: 1, name: "node", mb: 30 }] }).killed).toBe("-KILL 20");
  });

  it("reads a program by its numbers, whatever it calls itself", () => {
    const { killed, wrote } = look({ used: 980, programs: [...HARNESS, { pid: 40, group: 40, name: "a) S 1 7 $(x) *", mb: 500 }] });
    expect(killed).toBe("-KILL -40");
    expect(endedForMemoryOf(wrote)?.name).toBe("a) S 1 7 $(x) *");
  });

  it("goes by 512 MB of room in a big container, and isn't there without a limit", () => {
    const programs = [...HARNESS, { pid: 40, group: 40, name: "cargo", mb: 14_000 }];
    const limit = String(16 * 1024 * MB);
    expect(look({ limit, used: 15_800, programs }).killed).toBe("");
    expect(look({ limit, used: 15_900, programs }).killed).toBe("-KILL -40");
    expect(look({ limit: "max", used: 15_900, programs })).toEqual({ killed: "", wrote: "", errors: "" });
  });
});

describe("what the guard ended, as it comes back", () => {
  it("is its last line, once", () => {
    const root = mkdtempSync(path.join(tmpdir(), "memory-guard-"));
    folders.push(root);
    const say = SAY_ENDED_FOR_MEMORY.replaceAll("/sluis", root);
    const said = () => spawnSync("sh", ["-c", `${say}\n${say}`], { encoding: "utf8" }).stdout;
    expect(said()).toBe("");
    writeFileSync(path.join(root, "ended-for-memory"), "1797711196 3436 python3\n1797711201 812 jest worker\n");
    expect(said()).toBe("memory 1797711201 812 jest worker\n");
  });

  it("is taken as the container's word: a name is cut and stripped, and any other line is nothing", () => {
    expect(endedForMemoryOf("1797711196 3436 python3")).toEqual({ at: 1797711196, mb: 3436, name: "python3" });
    expect(endedForMemoryOf(`1 2 \u001b[2J${"x".repeat(80)}`)?.name).toBe(`?[2J${"x".repeat(36)}`);
    for (const other of ["", "python3", "1 x python3", "1 2 "]) expect(endedForMemoryOf(other)).toBeUndefined();
  });

  it("is said with how much it used, how much there was, and where to give more", () => {
    expect(endedForMemoryWords({ name: "python3", mb: 3436, at: 1 }, 4)).toBe("sluis ended python3, which used 3.4 GB, since this terminal was close to its 4 GB of memory. If it needs that much, give its pod more under Memory, in Settings, under Terminals.");
    expect(endedForMemoryWords({ name: "node", mb: 812, at: 1 }, 1)).toContain("which used 812 MB");
  });
});
