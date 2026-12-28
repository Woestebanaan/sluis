#!/usr/bin/env node
/**
 * A version's release on GitHub (PLAN.md M27, step 9e; README, "Releasing a version"): the files
 * every copy of sluis updates itself from, and latest.json, the manifest that says which they are.
 * Through `gh`, which has to be signed in with the right to write releases.
 *
 *   node scripts/release.mjs draft vX.Y.Z <folder>   in release.yml: Windows' and Linux's files from
 *                                                      <folder> into the tag's draft release, made
 *                                                      if it isn't there, with CHANGELOG.md's entry
 *   pnpm release mac vX.Y.Z                           on the Mac, after `pnpm desktop:app cask --dmg`:
 *                                                      the Mac's update and its disk image into the
 *                                                      draft, then the manifest
 *   pnpm release manifest vX.Y.Z [--without-mac]      the manifest alone, from what the draft has
 *
 * Publishing the draft stays mine, on GitHub. Every copy reads the latest published release's
 * latest.json (tauri.conf.json, plugins.updater.endpoints), so a release published without one, or
 * without a system's entry in it, is a failed look for that system's copies: the manifest refuses
 * to leave out the Mac unless told to.
 *
 * A beta, vX.Y.Z-beta.N, is a pre-release on GitHub, which is never the latest release: no copy
 * updates to one, and apt and dnf don't get it (repositories.mjs). It's downloaded by hand, and
 * gets no latest.json, so one published as a normal release by mistake is a failed look and never
 * an update for everybody.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The repository whose releases every copy reads, from the updater's own address. */
const GITHUB = (() => {
  const config = JSON.parse(readFileSync(path.join(repo, "apps/desktop/shell/src-tauri/tauri.conf.json"), "utf8"));
  const endpoint = config.plugins?.updater?.endpoints?.[0] ?? "";
  const found = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\//.exec(endpoint);
  if (!found) fail(`tauri.conf.json's updater address (${endpoint || "none"}) isn't a GitHub repository's releases, which this script writes to.`);
  return found[1];
})();
/**
 * Each system's update, as latest.json names it (`<os>-<arch>-<installer>`, which the updater
 * looks for first; docs/notes/updates.md) and as its file ends. A .deb or .rpm reads the
 * AppImage's entry, only to say a new version is out (the shell's updates.rs).
 */
const SYSTEMS = [
  { key: "darwin-aarch64-app", what: "the Mac's update", ending: "_aarch64.app.tar.gz" },
  { key: "windows-x86_64-nsis", what: "Windows' installer", ending: "_x64-setup.exe" },
  { key: "linux-x86_64-appimage", what: "Linux's AppImage", ending: "_amd64.AppImage" },
];

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
const gh = (args, options = {}) => {
  try {
    return execFileSync("gh", ["--repo", GITHUB, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], ...options });
  } catch (error) {
    if (error.code === "ENOENT") fail("GitHub's command line (gh) isn't installed here. Install it (https://cli.github.com) and sign in with gh auth login.");
    throw error;
  }
};

/** The version a tag names, which has to be the one package.json says: the app shows that one, and its updates are signed with it. */
function versionOf(tag) {
  const found = /^v(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(tag ?? "");
  if (!found) fail(`"${tag ?? ""}" isn't a version's tag, such as v0.57.0.`);
  const { version } = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
  if (version !== found[1]) fail(`The tag says ${found[1]}, but package.json says ${version}. Tag the commit that sets the version (README, "Releasing a version").`);
  return found[1];
}

/** Whether a version is a beta: one with `-…` after its three numbers, such as 0.67.0-beta.1. */
const isBeta = (version) => version.includes("-");

/** A version's entry in CHANGELOG.md, without its heading: the release's notes and the manifest's. */
function notesFor(version) {
  const lines = readFileSync(path.join(repo, "CHANGELOG.md"), "utf8").split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+v?${version.replaceAll(".", "\\.")}(\\s|$)`).test(line));
  if (start < 0) fail(`CHANGELOG.md has no entry for ${version}. Rename its Unreleased to "## ${version} — <today>", commit, and tag that commit.`);
  const end = lines.findIndex((line, index) => index > start && /^#{1,2}\s/.test(line));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

/** The tag's release: whether it's still a draft, and its files. Undefined when there's none. */
function releaseOf(tag) {
  try {
    return JSON.parse(gh(["release", "view", tag, "--json", "isDraft,assets"]));
  } catch (error) {
    if (/release not found/i.test(String(error.stderr))) return undefined;
    fail(`gh couldn't read the release ${tag}: ${String(error.stderr).trim()}`);
  }
}

/** Files into the tag's release, which has to be a draft still: what people already downloaded doesn't change under them. */
function upload(tag, files) {
  const release = releaseOf(tag);
  if (!release) fail(`There's no release ${tag} yet. Its tag makes the draft (release.yml): wait for that run, then do this again.`);
  if (!release.isDraft) fail(`The release ${tag} is published already, and its files stay as they are. Make a new version instead.`);
  gh(["release", "upload", tag, ...files, "--clobber"], { stdio: ["pipe", "inherit", "inherit"] });
}

function draft(tag, folder) {
  const version = versionOf(tag);
  const notes = notesFor(version);
  const names = existsSync(folder) ? readdirSync(folder) : [];
  const files = [];
  for (const { what, ending } of SYSTEMS.slice(1)) {
    const name = `sluis_${version}${ending}`;
    if (!names.includes(name) || !names.includes(`${name}.sig`)) fail(`${folder} has no ${name} with its ${name}.sig (${what}). The build's own run says why.`);
    files.push(name, `${name}.sig`);
  }
  for (const name of [`sluis_${version}_amd64.deb`, `sluis-${version}-1.x86_64.rpm`]) {
    if (!names.includes(name)) fail(`${folder} has no ${name}. Linux's build says why.`);
    files.push(name);
  }
  const release = releaseOf(tag);
  if (!release) {
    gh(["release", "create", tag, "--draft", ...(isBeta(version) ? ["--prerelease"] : []), "--verify-tag", "--title", `sluis ${version}`, "--notes-file", "-"], { input: notes });
    console.log(`Made the draft ${isBeta(version) ? "pre-release" : "release"} ${tag}, with CHANGELOG.md's entry for ${version}.`);
  }
  upload(
    tag,
    files.map((name) => path.join(folder, name)),
  );
  console.log(`\nThe draft ${tag} has Windows' and Linux's files. On the Mac: pnpm desktop:app cask --dmg, then pnpm release mac ${tag}.`);
}

function mac(tag) {
  const version = versionOf(tag);
  const built = path.join(repo, "apps/desktop/shell/src-tauri/target/release/bundle/macos/sluis.app.tar.gz");
  if (!existsSync(built) || !existsSync(`${built}.sig`)) fail(`There's no ${path.relative(repo, built)} with its signature. Build the cask's shape first: pnpm desktop:app cask --dmg.`);
  // The archive's name says nothing of its version; the app inside it has to be this one.
  const inside = execFileSync("tar", ["-xzOf", built, "sluis.app/Contents/Info.plist"], { encoding: "utf8" });
  const shown = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(inside)?.[1];
  if (shown !== version) fail(`The Mac's update that's built is sluis ${shown ?? "of an unknown version"}, not ${version}. Build it again from ${tag}: pnpm desktop:app cask --dmg.`);
  // Every Mac build takes away an earlier one's disk image, so one that's here means the update is
  // from the same build: signed with the Developer ID and notarized.
  const image = path.join(repo, `apps/desktop/shell/src-tauri/target/release/bundle/dmg/sluis_${version}_aarch64.dmg`);
  if (!existsSync(image)) fail(`There's no ${path.relative(repo, image)}: the last build was for this Mac only. Build it for others: pnpm desktop:app cask --dmg (README step 15).`);
  try {
    execFileSync("xcrun", ["stapler", "validate", image], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    fail(`${path.relative(repo, image)} doesn't have Apple's ticket, so other Macs would refuse it:\n${`${error.stdout ?? ""}${error.stderr ?? ""}`.trim()}\nBuild it again: pnpm desktop:app cask --dmg.`);
  }
  const scratch = mkdtempSync(path.join(tmpdir(), "sluis-release-"));
  try {
    const name = path.join(scratch, `sluis_${version}${SYSTEMS[0].ending}`);
    copyFileSync(built, name);
    copyFileSync(`${built}.sig`, `${name}.sig`);
    upload(tag, [name, `${name}.sig`, image]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (!isBeta(version)) return manifest(tag, { withoutMac: false });
  console.log(
    `\nThe draft ${tag} has the Mac's app too. It's a beta, so it gets no latest.json and no copy updates to it.\n` +
      `Look it over and publish it as a pre-release: gh release edit ${tag} --draft=false --prerelease`,
  );
}

function manifest(tag, { withoutMac }) {
  const version = versionOf(tag);
  if (isBeta(version)) fail(`${version} is a beta, which no copy updates to, so it gets no latest.json. Publish it as a pre-release: gh release edit ${tag} --draft=false --prerelease`);
  const release = releaseOf(tag);
  if (!release) fail(`There's no release ${tag} yet. Its tag makes the draft (release.yml): wait for that run, then do this again.`);
  const names = new Set(release.assets.map((asset) => asset.name));
  const platforms = {};
  for (const { key, what, ending } of SYSTEMS) {
    const name = `sluis_${version}${ending}`;
    if (!names.has(name) || !names.has(`${name}.sig`)) {
      if (key.startsWith("darwin") && withoutMac) continue;
      fail(
        `The release ${tag} has no ${name} with its signature (${what}), so every such copy's next look would fail.` +
          (key.startsWith("darwin") ? `\nAdd it from the Mac with pnpm release mac ${tag}, or leave the Mac out on purpose: pnpm release manifest ${tag} --without-mac` : "\nRun the release's build again from the Actions tab."),
      );
    }
    const signature = gh(["release", "download", tag, "--pattern", `${name}.sig`, "--output", "-"]).trim();
    platforms[key] = { signature, url: `https://github.com/${GITHUB}/releases/download/${tag}/${name}` };
  }
  const scratch = mkdtempSync(path.join(tmpdir(), "sluis-release-"));
  try {
    const file = path.join(scratch, "latest.json");
    writeFileSync(file, `${JSON.stringify({ version, notes: notesFor(version), pub_date: new Date().toISOString().replace(/\.\d+Z$/, "Z"), platforms }, null, 2)}\n`);
    upload(tag, [file]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(
    `\nlatest.json is in the draft ${tag}, for ${Object.keys(platforms).join(", ")}.\n` +
      `Look it over and publish it: https://github.com/${GITHUB}/releases (or gh release edit ${tag} --draft=false).\n` +
      "Publishing brings the .deb and .rpm to apt and dnf (repositories.yml).",
  );
}

const [command, tag, ...rest] = process.argv.slice(2);
if (command === "draft") draft(tag, rest[0] ?? "");
else if (command === "mac") mac(tag);
else if (command === "manifest") manifest(tag, { withoutMac: rest.includes("--without-mac") });
else fail("Usage: pnpm release mac vX.Y.Z | pnpm release manifest vX.Y.Z [--without-mac] | node scripts/release.mjs draft vX.Y.Z <folder>");
