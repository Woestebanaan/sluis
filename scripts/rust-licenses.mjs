#!/usr/bin/env node
/**
 * The licenses of the Rust packages in the desktop app's shell (apps/desktop/shell/src-tauri),
 * for hard rule 5 in CLAUDE.md. `pnpm licenses` knows npm's packages only, so these are listed
 * with cargo: every package the shell is built from on the systems it's built for (TARGETS),
 * with the license its own Cargo.toml names.
 *
 *   pnpm license:rust      writes rust-licenses.json beside Cargo.lock. Needs cargo.
 *
 * scripts/license-check.mjs checks that file against the allowlist wherever it runs, CI's
 * runners without cargo included, and that it was made from the Cargo.lock that's there now.
 * Where cargo is installed it also lists the packages again and compares, so the file can't
 * say something cargo doesn't.
 *
 * Cargo.lock names packages for every system Tauri runs on (Windows, Linux, Android, iOS).
 * Only what TARGETS need is built into the app, and only that is listed. A new system goes in
 * TARGETS first, so its packages are checked before anything is built for it. Every feature of
 * the shell is on while listing: the updater is one (Cargo.toml), and its packages are in every
 * shape but the Mac App Store's.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shell = path.join(repo, "apps/desktop/shell/src-tauri");
const LOCK = path.join(shell, "Cargo.lock");
const LISTING = path.join(shell, "rust-licenses.json");
/** The systems the app is built for today: a Mac, on Apple's chips and on Intel's, and Windows and Linux on Intel's and AMD's (PLAN.md M27, step 7). */
export const TARGETS = ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"];

/** Whether the shell is in the repository at all. */
export const hasShell = () => existsSync(LOCK);

export const lockHash = () => createHash("sha256").update(readFileSync(LOCK)).digest("hex");

export function hasCargo() {
  try {
    execFileSync("cargo", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Every package the shell is built from on TARGETS with any of its features, apart from the
 * shell itself, sorted. The license is the package's own SPDX expression, as it wrote it; empty
 * when it names none. `--locked`: exactly the versions in Cargo.lock, or cargo says they don't
 * fit.
 */
export function listPackages() {
  const found = new Map();
  for (const target of TARGETS) {
    const output = execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--all-features", "--filter-platform", target, "--manifest-path", path.join(shell, "Cargo.toml")], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const metadata = JSON.parse(output);
    const used = new Set(metadata.resolve.nodes.map((node) => node.id));
    for (const pkg of metadata.packages) {
      // Without a source it's a package of this repository: the shell.
      if (!used.has(pkg.id) || pkg.source === null) continue;
      found.set(`${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, license: pkg.license ?? "" });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

export const readListing = () => JSON.parse(readFileSync(LISTING, "utf8"));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!hasCargo()) {
    console.error("cargo isn't installed here, so the Rust packages can't be listed. Run this on a machine with Rust (https://rustup.rs).");
    process.exit(1);
  }
  const packages = listPackages();
  const listing = {
    about: "The Rust packages the desktop app's shell is built from, with their licenses. Written by scripts/rust-licenses.mjs from `cargo metadata`; don't edit it. Run `pnpm license:rust` after Cargo.lock changes.",
    lock: lockHash(),
    targets: TARGETS,
    packages,
  };
  writeFileSync(LISTING, `${JSON.stringify(listing, null, 2)}\n`);
  console.log(`Listed ${packages.length} Rust packages for ${TARGETS.join(" and ")} in ${path.relative(repo, LISTING)}. Now run pnpm license:check.`);
}
