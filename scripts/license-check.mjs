#!/usr/bin/env node
/**
 * Fails when any dependency, direct or transitive, uses a license outside the
 * allowlist in CLAUDE.md (hard rule 5).
 *
 * Some transitive packages are data, not code. Each such case goes in
 * license-exceptions.json with a reason, and only after asking first:
 *   { "exceptions": [{ "package": "caniuse-lite", "license": "CC-BY-4.0", "reason": "..." }] }
 *
 * Usage: node scripts/license-check.mjs [licenses.json]
 * The optional file holds `pnpm licenses list --json --recursive` output, for testing this script.
 *
 * --recursive matters: without it pnpm only lists the root package's dependencies
 * and skips every app and package in the workspace. The check below fails if
 * anything a workspace package declares is missing from the listing.
 *
 * The desktop app's shell is Rust, which pnpm doesn't know. Its packages are listed with their
 * licenses in apps/desktop/shell/src-tauri/rust-licenses.json (scripts/rust-licenses.mjs) and
 * checked here against the same allowlist: see rustProblems below.
 *
 * Linux's AppImage carries system libraries from the machine it's built on, which rule 5 allows
 * under a second list as well, for them alone. They're recorded by hand, package by package, in
 * apps/desktop/shell/appimage-libraries.json, which `pnpm desktop:app linux` holds to the
 * AppImage it built; here each recorded license is held to the two lists: see appImageProblems.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hasCargo, hasShell, listPackages, lockHash, readListing, TARGETS } from "./rust-licenses.mjs";

const ALLOWED = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "ISC",
  "PostgreSQL",
  "MPL-2.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "Python-2.0",
  "Unicode-3.0",
  "Zlib",
]);
/** A license with an exception, allowed as this whole pair only: LLVM's, for `target-lexicon` in Linux's build (PLAN.md M27). */
const ALLOWED_WITH = new Set(["Apache-2.0 WITH LLVM-exception"]);
/**
 * Rule 5's second list: allowed besides the first, for the system libraries inside Linux's
 * AppImage and nothing else (decided 2026-12-09, PLAN.md M27). The LicenseRef- ones have no SPDX
 * identifier: public domain, and MIT's license for Kerberos.
 */
const ALLOWED_IN_APPIMAGE = new Set([
  "LGPL-2.0-or-later",
  "LGPL-2.1-only",
  "LGPL-2.1-or-later",
  "LGPL-3.0-or-later",
  "GPL-2.0-or-later",
  "AFL-2.1",
  "IJG",
  "libpng-2.0",
  "libtiff",
  "bzip2-1.0.6",
  "curl",
  "OLDAP-2.8",
  "BSD-Attribution-HPND-disclaimer",
  "blessing",
  "Beerware",
  "LicenseRef-public-domain",
  "LicenseRef-MIT-Kerberos",
]);
const ALLOWED_WITH_IN_APPIMAGE = new Set(["GPL-3.0-or-later WITH GCC-exception-3.1", "BSD-3-Clause WITH PCRE2-exception"]);
const IN_APPIMAGE = { licenses: new Set([...ALLOWED, ...ALLOWED_IN_APPIMAGE]), pairs: new Set([...ALLOWED_WITH, ...ALLOWED_WITH_IN_APPIMAGE]) };

/**
 * Whether an SPDX expression can be satisfied with allowed licenses: OR needs
 * one side, AND needs both. Anything that doesn't parse is not allowed.
 */
function isAllowed(expression, { licenses, pairs } = { licenses: ALLOWED, pairs: ALLOWED_WITH }) {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;

  function parseOr() {
    let result = parseAnd();
    while (/^or$/i.test(tokens[position] ?? "")) {
      position++;
      const right = parseAnd();
      result = result || right;
    }
    return result;
  }
  function parseAnd() {
    let result = parseTerm();
    while (/^and$/i.test(tokens[position] ?? "")) {
      position++;
      const right = parseTerm();
      result = result && right;
    }
    return result;
  }
  function parseTerm() {
    const token = tokens[position++];
    if (token === "(") {
      const inner = parseOr();
      if (tokens[position++] !== ")") throw new Error("unbalanced parentheses");
      return inner;
    }
    if (token === undefined || token === ")") throw new Error("expected a license");
    // "GPL-2.0 WITH Classpath-exception-2.0" isn't on the list; "Apache-2.0 WITH LLVM-exception" is.
    if (/^with$/i.test(tokens[position] ?? "")) {
      const exception = tokens[position + 1];
      position += 2;
      return exception !== undefined && pairs.has(`${token} WITH ${exception}`);
    }
    return licenses.has(token);
  }

  try {
    const result = parseOr();
    return position === tokens.length && result;
  } catch {
    return false;
  }
}

function pnpmJson(...args) {
  const output = execFileSync("pnpm", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(output);
}

function readLicenses() {
  const file = process.argv[2];
  if (file) return JSON.parse(readFileSync(file, "utf8"));
  return pnpmJson("licenses", "list", "--json", "--recursive");
}

/** Everything the workspace's package.json files declare, apart from our own packages. */
function declaredDependencies() {
  const names = new Set();
  for (const project of pnpmJson("list", "--recursive", "--json", "--depth", "0")) {
    for (const group of [project.dependencies, project.devDependencies]) {
      for (const name of Object.keys(group ?? {})) if (!name.startsWith("@planner/")) names.add(name);
    }
  }
  return names;
}

const { exceptions } = JSON.parse(readFileSync(new URL("../license-exceptions.json", import.meta.url), "utf8"));
const excepted = new Map(exceptions.map((e) => [`${e.package}@@${e.license}`, e]));
const usedExceptions = new Set();

const problems = [];
const listed = new Set();
let packageCount = 0;
for (const [license, packages] of Object.entries(readLicenses())) {
  for (const pkg of packages) {
    packageCount++;
    listed.add(pkg.name);
    const key = `${pkg.name}@@${license}`;
    if (excepted.has(key)) {
      usedExceptions.add(key);
      continue;
    }
    if (!isAllowed(license)) problems.push(`  ${pkg.name} (${(pkg.versions ?? []).join(", ")}): ${license}`);
  }
}

for (const key of excepted.keys()) {
  if (!usedExceptions.has(key)) {
    const { package: name, license } = excepted.get(key);
    problems.push(`  ${name}: listed in license-exceptions.json as ${license}, but no installed package matches. Remove the entry.`);
  }
}

if (!process.argv[2]) {
  for (const name of declaredDependencies()) {
    if (!listed.has(name)) problems.push(`  ${name}: declared in the workspace but pnpm reported no license for it, so it wasn't checked.`);
  }
}

/**
 * The Rust packages of the desktop app's shell. The committed listing has to be the one made
 * from today's Cargo.lock for today's targets, and every license in it has to be allowed. An
 * older crate writes "MIT/Apache-2.0", which is an "or". With cargo here, the packages are
 * listed again and compared, so the file can't differ from what cargo says; CI's runners have
 * no cargo and check the file as it's committed.
 */
function rustProblems() {
  const found = [];
  let listing;
  try {
    listing = readListing();
  } catch {
    return { count: 0, reread: false, found: ["  The shell's Rust packages aren't listed (apps/desktop/shell/src-tauri/rust-licenses.json is missing or isn't JSON). Run pnpm license:rust where cargo is installed."] };
  }
  const packages = Array.isArray(listing.packages) ? listing.packages : [];
  if (listing.lock !== lockHash()) found.push("  Cargo.lock changed since the shell's Rust packages were listed. Run pnpm license:rust where cargo is installed, and commit rust-licenses.json.");
  if (JSON.stringify(listing.targets) !== JSON.stringify(TARGETS)) found.push(`  rust-licenses.json lists the packages for ${JSON.stringify(listing.targets)}, and the app is built for ${JSON.stringify(TARGETS)}. Run pnpm license:rust.`);
  if (packages.length === 0) found.push("  rust-licenses.json lists no packages. Run pnpm license:rust where cargo is installed.");
  for (const pkg of packages) {
    if (!pkg.license) found.push(`  ${pkg.name} (${pkg.version}, Rust): names no license.`);
    else if (!isAllowed(pkg.license.replace(/\s*\/\s*/g, " OR "))) found.push(`  ${pkg.name} (${pkg.version}, Rust): ${pkg.license}`);
  }
  const reread = hasCargo();
  if (reread) {
    try {
      if (JSON.stringify(listPackages()) !== JSON.stringify(packages)) found.push("  rust-licenses.json isn't what cargo lists for Cargo.lock now. Run pnpm license:rust, and commit the result.");
    } catch (error) {
      found.push(`  cargo couldn't list the shell's packages, so rust-licenses.json wasn't compared with it: ${String(error.stderr || error.message).trim().split("\n").pop()}`);
    }
  }
  return { count: packages.length, reread, found };
}

const rust = hasShell() ? rustProblems() : undefined;
if (rust) problems.push(...rust.found);

/** The AppImage's packages as recorded: each once, each with a license the two lists allow. */
function appImageProblems() {
  const file = new URL("../apps/desktop/shell/appimage-libraries.json", import.meta.url);
  let packages;
  try {
    packages = JSON.parse(readFileSync(file, "utf8")).packages;
  } catch {
    return { count: 0, found: ["  apps/desktop/shell/appimage-libraries.json is missing or isn't JSON: it records the AppImage's libraries (README step 15)."] };
  }
  const found = [];
  const names = new Set();
  for (const { package: name, license } of Array.isArray(packages) ? packages : []) {
    if (names.has(name)) found.push(`  ${name} (AppImage): recorded twice in appimage-libraries.json.`);
    names.add(name);
    if (!license) found.push(`  ${name} (AppImage): no license recorded.`);
    else if (!isAllowed(license, IN_APPIMAGE)) found.push(`  ${name} (AppImage): ${license}`);
  }
  if (names.size === 0) found.push("  appimage-libraries.json records no packages.");
  return { count: names.size, found };
}

const appImage = hasShell() ? appImageProblems() : undefined;
if (appImage) problems.push(...appImage.found);

if (problems.length > 0) {
  console.error(`License check failed. Replace these packages, or ask before listing data-only ones in license-exceptions.json:\n${problems.join("\n")}`);
  process.exit(1);
}
if (packageCount === 0) {
  console.error("License check failed: pnpm reported no packages. Run pnpm install first.");
  process.exit(1);
}
const rustSaid = rust ? ` The desktop app's shell: ${rust.count} Rust packages${rust.reread ? ", read again from cargo" : ", as listed (no cargo here to read them again)"}.` : "";
const appImageSaid = appImage ? ` Linux's AppImage: ${appImage.count} system packages, as recorded.` : "";
console.log(`License check passed: ${packageCount} packages, ${usedExceptions.size} listed exceptions.${rustSaid}${appImageSaid}`);
