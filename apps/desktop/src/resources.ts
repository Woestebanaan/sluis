/**
 * Where the files beside the code are (PLAN.md milestone 25), and which version of sluis this is
 * (M27, step 9a: a data folder keeps the version that last opened it). Run from the repository,
 * they're where each package keeps them: the web app's build, the database package's migrations,
 * the agent's sources, run through tsx, and the version in the repository's package.json. In a
 * built package (build.mjs) all the code is one file, and the rest sits beside it: `web/`,
 * `migrations/`, `agent.mjs`, and a package.json with the version.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MIGRATIONS_FOLDER } from "@planner/db";
import { z } from "zod";

/** Set to true by build.mjs when it bundles the code. Not defined when run from the repository. */
declare const __SLUIS_PACKAGED__: boolean | undefined;

export const PACKAGED = typeof __SLUIS_PACKAGED__ !== "undefined" && __SLUIS_PACKAGED__ === true;

const beside = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export interface Resources {
  /** The web build to serve. */
  web: string;
  migrations: string;
  /** How to start the agent's process: what follows the Node binary, and from where. */
  agent: { args: string[]; cwd: string };
  /** This sluis's version, as the release has it: "0.57.0". It names the copy kept before a version changes the database (folder.ts). */
  version: string;
}

/** A version as a release names it, which also goes into a folder's name: digits and dots, and a suffix such as "-rc.1". */
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, "isn't a version such as 0.57.0");

function versionIn(file: string): string {
  const parsed = z.object({ version: versionSchema }).safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(`${file} has no version sluis can use: ${parsed.error.issues[0]?.message ?? "it's missing"}. Build sluis again.`);
  return parsed.data.version;
}

export const resources: Resources = PACKAGED
  ? { web: beside("./web"), migrations: beside("./migrations"), agent: { args: [beside("./agent.mjs")], cwd: beside("./") }, version: versionIn(beside("./package.json")) }
  : {
      web: beside("../../web/dist"),
      migrations: MIGRATIONS_FOLDER,
      agent: { args: ["--import", "tsx", "src/index.ts"], cwd: beside("../../agent") },
      version: versionIn(beside("../../../package.json")),
    };
