#!/usr/bin/env node
/**
 * sluis's apt and dnf repositories (PLAN.md M27, step 9e; README, "Releasing a version"), for
 * GitHub Pages: the system's own updater brings a new version to a .deb or an .rpm, as VS Code's
 * repositories do, and the app only says one is out. repositories.yml runs this when a release is
 * published, and Pages serves the folder it writes:
 *
 *   node scripts/repositories.mjs <folder>
 *
 *   <folder>/apt    an apt repository (dists/stable, pool/main), its InRelease and Release.gpg signed
 *   <folder>/rpm    a dnf repository: each .rpm signed, and repodata/repomd.xml with repomd.xml.asc
 *   <folder>/rpm/sluis.repo, <folder>/sluis.asc   what README's commands add, and the public key
 *
 * Built whole each time from the last three published releases, so nothing is kept between runs
 * and the site stays far under Pages' 1 GB. The key that signs it all is the repository key
 * (README step 17), in SLUIS_REPOSITORY_KEY: an armored private key without a password, kept in
 * Actions' secrets; its public half is in apps/desktop/shell/linux/repository.asc, which the .deb
 * carries. Needs gh, gpg, apt-ftparchive (apt-utils), createrepo_c and rpmsign (rpm), as Ubuntu has them.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** How many published versions the repositories keep: enough to go back by hand, and far under Pages' 1 GB. */
const VERSIONS = 3;

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
const run = (command, args, options = {}) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"], ...options });
  } catch (error) {
    if (error.code === "ENOENT") fail(`${command} isn't installed here. On Ubuntu: sudo apt-get install gh gnupg apt-utils createrepo-c rpm`);
    fail(`${command} ${args.join(" ")} failed:\n${String(error.stderr ?? error.message).trim()}`);
  }
};

/** The repository whose releases these come from, and the Pages address that serves them, from the updater's own address. */
const { github, pages } = (() => {
  const config = JSON.parse(readFileSync(path.join(repo, "apps/desktop/shell/src-tauri/tauri.conf.json"), "utf8"));
  const found = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\//.exec(config.plugins?.updater?.endpoints?.[0] ?? "");
  if (!found) fail("tauri.conf.json's updater address isn't a GitHub repository's releases, which this script reads.");
  return { github: `${found[1]}/${found[2]}`, pages: `https://${found[1].toLowerCase()}.github.io/${found[2]}` };
})();

const out = process.argv[2];
if (!out) fail("Usage: node scripts/repositories.mjs <folder>");
const key = process.env.SLUIS_REPOSITORY_KEY?.trim();
if (!key) fail("SLUIS_REPOSITORY_KEY isn't set. It's the repository key's private half (README step 17), from Actions' secrets.");

const scratch = mkdtempSync(path.join(tmpdir(), "sluis-repositories-"));
try {
  // A keyring of its own, which only this run sees.
  const gnupg = path.join(scratch, "gnupg");
  mkdirSync(gnupg, { mode: 0o700 });
  const gpg = (args, options) => run("gpg", ["--homedir", gnupg, "--batch", "--yes", ...args], options);
  gpg(["--import"], { input: key });
  const secret = gpg(["--list-secret-keys", "--with-colons"])
    .split("\n")
    .filter((line) => line.startsWith("fpr:"));
  if (secret.length === 0) fail("SLUIS_REPOSITORY_KEY holds no private key. Put the key's private half there: README step 17.");
  const fingerprint = secret[0].split(":")[9];
  const publicKey = gpg(["--armor", "--export", fingerprint]);
  const carried = readFileSync(path.join(repo, "apps/desktop/shell/linux/repository.asc"), "utf8");
  if (gpg(["--with-colons", "--import-options", "show-only", "--import"], { input: carried }).indexOf(`fpr:::::::::${fingerprint}:`) < 0) {
    fail("The key in SLUIS_REPOSITORY_KEY isn't the one apps/desktop/shell/linux/repository.asc holds, which the .deb gives apt: apt would refuse this repository. Use the same key for both (README step 17).");
  }

  const tags = JSON.parse(run("gh", ["--repo", github, "release", "list", "--exclude-drafts", "--exclude-pre-releases", "--limit", String(VERSIONS), "--json", "tagName"])).map((release) => release.tagName);
  if (tags.length === 0) fail(`${github} has no published release yet, so there's nothing to put in the repositories.`);
  const downloads = path.join(scratch, "downloads");
  for (const tag of tags) {
    run("gh", ["--repo", github, "release", "download", tag, "--pattern", "sluis_*_amd64.deb", "--pattern", "sluis-*.x86_64.rpm", "--dir", downloads]);
  }
  const files = readdirSync(downloads);
  const debs = files.filter((name) => name.endsWith(".deb"));
  const rpms = files.filter((name) => name.endsWith(".rpm"));
  if (debs.length === 0 || rpms.length === 0) fail(`The releases ${tags.join(", ")} hold no .deb or no .rpm, so a repository would be empty.`);

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, "sluis.asc"), publicKey);

  // apt: the packages in pool/, their list in dists/stable/main/binary-amd64, and the signed Release over it.
  const apt = path.join(out, "apt");
  const pool = path.join(apt, "pool/main/s/sluis");
  const binaries = path.join(apt, "dists/stable/main/binary-amd64");
  mkdirSync(pool, { recursive: true });
  mkdirSync(binaries, { recursive: true });
  for (const name of debs) copyFileSync(path.join(downloads, name), path.join(pool, name));
  const packages = run("apt-ftparchive", ["packages", "pool"], { cwd: apt });
  writeFileSync(path.join(binaries, "Packages"), packages);
  run("gzip", ["-9", "--keep", "--no-name", path.join(binaries, "Packages")]);
  const fields = { Origin: "sluis", Label: "sluis", Suite: "stable", Codename: "stable", Architectures: "amd64", Components: "main", Description: "sluis's own repository" };
  const release = run("apt-ftparchive", [...Object.entries(fields).flatMap(([name, value]) => ["-o", `APT::FTPArchive::Release::${name}=${value}`]), "release", "dists/stable"], { cwd: apt });
  const releaseFile = path.join(apt, "dists/stable/Release");
  writeFileSync(`${releaseFile}.new`, release);
  renameSync(`${releaseFile}.new`, releaseFile);
  gpg(["--local-user", fingerprint, "--clearsign", "--output", path.join(apt, "dists/stable/InRelease"), releaseFile]);
  gpg(["--local-user", fingerprint, "--armor", "--detach-sign", "--output", path.join(apt, "dists/stable/Release.gpg"), releaseFile]);

  // dnf: each package signed, then repodata/ over them with repomd.xml signed.
  const rpm = path.join(out, "rpm");
  mkdirSync(rpm, { recursive: true });
  for (const name of rpms) {
    copyFileSync(path.join(downloads, name), path.join(rpm, name));
    run("rpmsign", ["--addsign", "--define", `_gpg_name ${fingerprint}`, "--define", `_gpg_path ${gnupg}`, path.join(rpm, name)]);
  }
  run("createrepo_c", ["--no-database", "--general-compress-type", "gz", rpm]);
  gpg(["--local-user", fingerprint, "--armor", "--detach-sign", "--output", path.join(rpm, "repodata/repomd.xml.asc"), path.join(rpm, "repodata/repomd.xml")]);
  writeFileSync(
    path.join(rpm, "sluis.repo"),
    `[sluis]\nname=sluis\nbaseurl=${pages}/rpm\nenabled=1\ngpgcheck=1\nrepo_gpgcheck=1\ngpgkey=${pages}/sluis.asc\n`,
  );

  writeFileSync(
    path.join(out, "index.html"),
    `<!doctype html>\n<meta charset="utf-8">\n<title>sluis's repositories</title>\n<p>sluis's apt and dnf repositories, with ${tags.join(", ")}. ` +
      `How to add them, and sluis itself: <a href="https://github.com/${github}#readme">github.com/${github}</a>.</p>\n`,
  );
  console.log(`Wrote ${out}: apt and dnf repositories with ${debs.length} .deb and ${rpms.length} .rpm, from ${tags.join(", ")}, signed with ${fingerprint}.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
