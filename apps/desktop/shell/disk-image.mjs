/**
 * The Mac's app for other people's Macs: notarized by Apple, and in a disk image (PLAN.md
 * milestone 27, "My Mac"; docs/notes/desktop.md, "A disk image, signed and notarized"). For
 * `pnpm desktop:app cask --dmg` alone, which build.mjs runs; README step 15 says how the
 * certificate and the notarizing password get on the Mac.
 *
 * Notarizing sends the signed app to Apple, which scans it by machine and gives it a ticket.
 * Stapling puts that ticket in the file itself, so a Mac without a network can check it too.
 * Nothing here is published, and the certificate's name is read from the Keychain rather than
 * written down: it's a person's name, and the repository is public.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** The Keychain's name for the notarizing password, as `notarytool store-credentials` saved it. */
const NOTARY_PROFILE = "sluis-notary";
/** How long to wait for Apple. Most answers take minutes; an account's first can take far longer. */
const NOTARY_TIMEOUT = "2h";
const KIND = "Developer ID Application: ";

/**
 * The certificate to sign with: SIGN_IDENTITY's, or the only Developer ID in the Keychain.
 * Checked with the notarizing password before anything is built, since both are used at the end.
 */
export function developerId(env, fail) {
  const listed = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8", env });
  const names = [...new Set([...listed.matchAll(/"([^"]+)"/g)].map(([, name]) => name).filter((name) => name.startsWith(KIND)))];
  const asked = env.SIGN_IDENTITY?.trim();
  if (asked && !names.includes(asked)) {
    fail(`SIGN_IDENTITY is "${asked}", which isn't a valid Developer ID Application certificate in this Mac's Keychain.\n${names.length > 0 ? `There is: ${names.join(", ")}. Leave SIGN_IDENTITY out to use the only one.` : "There is none: README step 15 says how to make one."}`);
  }
  if (!asked && names.length === 0) {
    fail("A disk image for other Macs is signed with a Developer ID Application certificate, and this Mac's Keychain has no valid one.\nREADME step 15 says how to make one. Without it, for this Mac only: pnpm desktop:app cask");
  }
  if (!asked && names.length > 1) fail(`There's more than one Developer ID certificate here: ${names.join(", ")}.\nSet SIGN_IDENTITY to the one to sign with.`);

  const answer = spawnSync("xcrun", ["notarytool", "history", "--keychain-profile", NOTARY_PROFILE, "--output-format", "json"], { encoding: "utf8", env });
  if (answer.status !== 0) {
    fail(`Apple's notary service didn't take the password kept as "${NOTARY_PROFILE}", or couldn't be reached:\n${(answer.stderr || answer.stdout).trim()}\nREADME step 15 says how to save it. If it mentions an agreement, accept that at https://developer.apple.com/account first.`);
  }
  return asked || names[0];
}

/** Has Apple notarize a zip or a disk image, and stops with Apple's own reasons when it won't. */
function notarize(file, env, fail) {
  const notary = (...args) => spawnSync("xcrun", ["notarytool", ...args, "--keychain-profile", NOTARY_PROFILE, "--output-format", "json"], { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  const read = (answer) => {
    try {
      return JSON.parse(answer.stdout);
    } catch {
      return {};
    }
  };
  console.log(`Sending ${path.basename(file)} to Apple`);
  const sent = notary("submit", file);
  const { id } = read(sent);
  if (sent.status !== 0 || !id) fail(`Apple's notary service didn't take ${file}:\n${(sent.stderr || sent.stdout).trim()}`);
  console.log(`Sent, as ${id}. Waiting for Apple's answer, up to ${NOTARY_TIMEOUT}`);
  const waited = notary("wait", id, "--timeout", NOTARY_TIMEOUT);
  // Asked again rather than read from the wait, whose answer differs when it gave up.
  const { status } = read(notary("info", id));
  if (status === "Accepted") return console.log("Accepted");
  if (status === "Invalid" || status === "Rejected") {
    const log = spawnSync("xcrun", ["notarytool", "log", id, "--keychain-profile", NOTARY_PROFILE], { encoding: "utf8", env });
    fail(`Apple didn't notarize ${path.basename(file)} (${status}). Its reasons:\n${(log.stdout || log.stderr).trim()}`);
  }
  fail(
    `Apple hasn't answered about ${path.basename(file)} yet (${status ?? "no status"}). ${(waited.stderr || "").trim()}\n` +
      `See how it stands with:\n  xcrun notarytool info ${id} --keychain-profile ${NOTARY_PROFILE}\nOnce it says Accepted, build again: Apple answers faster about what it has seen.`,
  );
}

/** Puts Apple's ticket in the file. The ticket can be a moment behind the answer, so it's asked a few times. */
function staple(file, env, fail) {
  for (let attempt = 1; ; attempt += 1) {
    const answer = spawnSync("xcrun", ["stapler", "staple", file], { encoding: "utf8", env });
    if (answer.status === 0) return;
    if (attempt === 5) fail(`Apple notarized ${file}, but its ticket couldn't be put in it:\n${(answer.stdout + answer.stderr).trim()}\nBuild again in a few minutes.`);
    execFileSync("sleep", ["15"]);
  }
}

/** The signed app, notarized and with its ticket in it. The update is made from it after this. */
export function notarizedApp(app, env, fail) {
  const scratch = mkdtempSync(path.join(tmpdir(), "sluis-notary-"));
  try {
    // Apple takes a zip, not a folder; the ticket goes in the app itself, which a zip can't hold.
    const zip = path.join(scratch, `${path.basename(app)}.zip`);
    execFileSync("ditto", ["-c", "-k", "--keepParent", app, zip], { stdio: "inherit", env });
    notarize(zip, env, fail);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  staple(app, env, fail);
  // What Gatekeeper, the check at a first start, says of it. It exits with an error when it refuses.
  execFileSync("spctl", ["--assess", "--type", "execute", "--verbose=2", app], { stdio: "inherit", env });
}

/** The disk image: the app beside a link to Applications to drag it to, signed and notarized itself. */
export function diskImage({ app, folder, name, version, id, identity, env, fail }) {
  const file = path.join(folder, `${name}_${version}_aarch64.dmg`);
  const scratch = mkdtempSync(path.join(tmpdir(), "sluis-dmg-"));
  try {
    execFileSync("ditto", [app, path.join(scratch, path.basename(app))], { stdio: "inherit", env });
    symlinkSync("/Applications", path.join(scratch, "Applications"));
    mkdirSync(folder, { recursive: true });
    // macOS 27 calls hdiutil deprecated and names `diskutil image`, which macOS 13 doesn't have.
    execFileSync("hdiutil", ["create", "-volname", name, "-srcfolder", scratch, "-fs", "HFS+", "-format", "UDZO", "-ov", file], { stdio: "inherit", env });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (!existsSync(file)) fail(`hdiutil finished, but there's no disk image at ${file}. Its output above says what it did.`);
  execFileSync("codesign", ["--sign", identity, "--timestamp", "--identifier", `${id}.dmg`, file], { stdio: "inherit", env });
  notarize(file, env, fail);
  staple(file, env, fail);
  execFileSync("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", file], { stdio: "inherit", env });
  return file;
}
