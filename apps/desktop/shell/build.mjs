#!/usr/bin/env node
/**
 * `pnpm desktop:app`: the desktop app, built from the repository (PLAN.md milestone 25, the
 * shell, and M27, step 7; docs/notes/desktop.md, "The shell in the repository", "Windows, built
 * on Linux" and "Linux, built on the runners"). It makes, in order:
 *
 *   1. the web build and the backend that runs without the repository (apps/desktop/dist)
 *   2. the Node the app carries: nodejs.org's own build, at the version and checksum below, with
 *      its LICENSE
 *   3. the open-source notices, THIRD-PARTY-NOTICES.txt in the backend's folder (scripts/notices.mjs,
 *      PLAN.md M27, step 9e): every license inside this shape, the AppImage's libraries' on Linux
 *   4. the Tauri shell around both (src-tauri), once its own tests pass where they can run
 *   5. on a Mac, the signature the place it's published asks for (sign.sh)
 *   6. in every shape but the Mac App Store's, the update and its signature (PLAN.md M27, step
 *      9b): the file the app updates itself from, with a `.sig` made with the update key
 *
 *   pnpm desktop:app          on a Mac: the Mac App Store's shape, sandboxed
 *   pnpm desktop:app cask     on a Mac: a Homebrew cask's shape, the hardened runtime, not sandboxed
 *   pnpm desktop:app cask --dmg  the same for other people's Macs, which a release needs: signed
 *                             with a Developer ID, notarized by Apple, and in a disk image too
 *                             (disk-image.mjs)
 *   pnpm desktop:app windows  on Linux (or a Mac with the same tools): Windows' installer, by
 *                             cross-compiling with cargo-xwin, as CI does (windows.yml)
 *   pnpm desktop:app linux    on Linux, x86_64: a .deb, an .rpm and an AppImage, as CI does
 *                             (linux.yml)
 *
 *   --compile-only, after windows or linux: everything up to Tauri's bundling, without the update
 *   key: the shell compiled, and its tests run where they can, exactly as the full build would,
 *   but no package made and nothing signed. linux.yml and windows.yml run it on main, so a
 *   version's tag finds Rust's compiled dependencies in Actions' cache.
 *
 * A Mac's signature is ad hoc, which runs on that Mac only, unless SIGN_IDENTITY names a
 * certificate or --dmg finds the Developer ID in the Keychain; Windows' installer and Linux's
 * packages aren't signed. Every shape needs Rust and Tauri's command line at the version below:
 * README step 15 says how to get them, and which other tools Windows and Linux need. Only --dmg
 * sends anything anywhere, the app and its disk image to Apple to notarize; nothing is published.
 *
 * The shapes that update themselves carry Tauri's updater (the shell's `updater` feature) and
 * need the update key (README step 16): its public half in tauri.conf.json, which the app checks
 * every update against, and its private half in TAURI_SIGNING_PRIVATE_KEY (the key's file or its
 * text) with TAURI_SIGNING_PRIVATE_KEY_PASSWORD, or Tauri asks for the password. On the Mac,
 * when they aren't set, the key's file is ~/.tauri/sluis-updates.key and its password is the
 * login Keychain's `sluis-updates`, where README step 16 keeps them. Only Tauri gets them: the
 * web build, the backend and the shell's tests run without.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { arch, homedir, platform, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { developerId, diskImage, notarizedApp } from "./disk-image.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const tauri = path.join(here, "src-tauri");

/** On the Mac, the update key's file and the Keychain item with its password (README step 16). */
const MAC_UPDATE_KEY = path.join(homedir(), ".tauri", "sluis-updates.key");
const MAC_UPDATE_KEY_PASSWORD = "sluis-updates";
/** Tauri's command line, the one the shell's packages were tried with (Cargo.toml has tauri itself). */
const TAURI_CLI = "2.12.6";
/**
 * What builds a Windows program away from Windows: it fetches Microsoft's C runtime and Windows
 * SDK, whose license terms using it accepts (accepted for sluis on 2026-12-08, PLAN.md M27).
 */
const CARGO_XWIN = "0.24.2";
/**
 * The Node inside the app. 26 is the line everything in docs/notes/desktop.md was run on, and
 * it's kept up until 2029-04-30. Each checksum is the one in nodejs.org's SHASUMS256.txt for
 * that file, so a download that isn't that file is refused. Tauri wants the program named after
 * the system it's for (bundle.externalBin), with `.exe` on Windows. It's `sluis-node` and not
 * `node` because Linux's packages put it in /usr/bin, where `node` is the system's own.
 */
const NODE = {
  version: "26.14.0",
  "aarch64-apple-darwin": { file: "node-v26.14.0-darwin-arm64", archive: "tar.gz", inside: "bin/node", sha256: "1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe" },
  "x86_64-pc-windows-msvc": { file: "node-v26.14.0-win-x64", archive: "zip", inside: "node.exe", sha256: "3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c" },
  "x86_64-unknown-linux-gnu": { file: "node-v26.14.0-linux-x64", archive: "tar.gz", inside: "bin/node", sha256: "a7fa9204c3f21869de0e3e6658ad8fbd119ade99de373d5791c3b72a7f34341c" },
};
/** Each shape's system, as Rust names it. */
const TARGETS = { store: "aarch64-apple-darwin", cask: "aarch64-apple-darwin", windows: "x86_64-pc-windows-msvc", linux: "x86_64-unknown-linux-gnu" };
/**
 * The shapes that update themselves (PLAN.md M27, step 9): all but the Mac App Store's, which
 * allows no updater of an app's own. Linux's .deb and .rpm get theirs from an apt and a dnf
 * repository, but they're signed all the same: Tauri signs every package it makes.
 */
const UPDATES = new Set(["cask", "windows", "linux"]);
/** What Tauri's build is told on top of tauri.conf.json, to make each update with its `.sig`. */
const UPDATE_FILES = JSON.stringify({ bundle: { createUpdaterArtifacts: true } });

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
const step = (text) => console.log(`\n== ${text}`);

/**
 * Holds the AppImage just built to appimage-libraries.json (CLAUDE.md, rule 5): every library
 * file in it, sluis's own backend aside, comes from an Ubuntu package recorded there, and every
 * package recorded there is still in it. dpkg says which package a file came from, so this
 * needs Debian or Ubuntu, as the runners are.
 */
function checkAppImage(appimage, productName) {
  const { packages } = JSON.parse(readFileSync(path.join(here, "appimage-libraries.json"), "utf8"));
  const recorded = new Map(packages.map(({ package: name, license }) => [name, license]));
  const scratch = mkdtempSync(path.join(tmpdir(), "sluis-appimage-"));
  try {
    run(appimage, ["--appimage-extract"], { cwd: scratch, stdio: "ignore" });
    const root = path.join(scratch, "squashfs-root");
    const libraries = new Set();
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.so(\.\d+)*$/.test(entry.name)) continue;
      const folder = path.relative(root, entry.parentPath);
      if (folder === `usr/lib/${productName}` || folder.startsWith(`usr/lib/${productName}/`)) continue;
      libraries.add(entry.name);
    }
    const answer = spawnSync("dpkg-query", ["--search", ...[...libraries].map((name) => `*/${name}`)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (answer.error) fail("The AppImage's libraries are checked against appimage-libraries.json with dpkg, which isn't here: build Linux's packages on Debian or Ubuntu, as CI does.");
    // "libglib2.0-0t64:amd64: /usr/lib/x86_64-linux-gnu/libglib-2.0.so.0", one or more owners per path.
    const owners = new Map([...libraries].map((name) => [name, new Set()]));
    for (const line of answer.stdout.split("\n")) {
      const at = line.indexOf(": ");
      if (at < 0 || line.startsWith("diversion by")) continue;
      const from = owners.get(path.posix.basename(line.slice(at + 2)));
      for (const owner of line.slice(0, at).split(", ")) from?.add(owner.split(":")[0]);
    }
    const carried = new Set();
    const problems = [];
    for (const [library, from] of owners) {
      const known = [...from].filter((name) => recorded.has(name));
      if (from.size === 0) problems.push(`  ${library}: no Ubuntu package has it, so where it came from and under which license isn't known.`);
      else if (known.length === 0) problems.push(`  ${library}: from ${[...from].join(" or ")}, which appimage-libraries.json doesn't record.`);
      for (const name of known) carried.add(name);
    }
    for (const name of recorded.keys()) {
      if (!carried.has(name)) problems.push(`  ${name}: recorded in appimage-libraries.json, but the AppImage no longer carries it. Take it out of the record.`);
    }
    if (problems.length > 0) {
      fail(
        `The AppImage doesn't match apps/desktop/shell/appimage-libraries.json:\n${problems.join("\n")}\n` +
          "Record a new package with its library's own license, as its upstream states it (its copyright file in /usr/share/doc names every license in its source), then run pnpm license:check, which holds it to rule 5's lists.",
      );
    }
    console.log(`The AppImage carries ${libraries.size} library files from ${carried.size} Ubuntu packages, each recorded with its license:`);
    for (const name of [...carried].sort()) console.log(`  ${name}: ${recorded.get(name)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: "inherit", ...options });
/**
 * Rust writes in a program where each package's source was, for its error messages: on a Mac that's
 * in the home folder, whose name is a person's. It's written as `~` instead. The other two are built
 * on GitHub's own machines.
 */
if (platform() === "darwin") {
  const asked = process.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ?? process.env.RUSTFLAGS?.split(" ") ?? [];
  process.env.CARGO_ENCODED_RUSTFLAGS = [...asked.filter(Boolean), `--remap-path-prefix=${homedir()}=~`].join("\x1f");
}
/** This environment without the update key and its password: for every step but Tauri's own. */
const withoutKey = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("TAURI_SIGNING_")));
/** Takes away the signatures an earlier build left in these folders, so `signed` sees this build's only. */
function forgetSignatures(...folders) {
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) if (name.endsWith(".sig")) rmSync(path.join(folder, name), { force: true });
  }
}
/** That a file Tauri was to sign has its `.sig` beside it. */
function signed(file) {
  if (!existsSync(`${file}.sig`)) fail(`${file} has no signature beside it (${path.basename(file)}.sig), so the app couldn't update from it. Tauri's output above says why.`);
  return file;
}

/**
 * The Mac's update: the signed app as a gzipped tar with `sluis.app` at its top, the way Tauri's
 * own build makes it. Made here, after sign.sh, since Tauri makes its own before the app is
 * signed for its shape. The updater drops each entry's first folder and unpacks the rest as the
 * new app (tauri-plugin-updater's macOS install), so every entry has to be inside `sluis.app/`,
 * and none may be one of the `._` files macOS's tar adds for extended attributes, which would
 * land in the app and break its signature (COPYFILE_DISABLE leaves them out).
 */
function macUpdate(app, version) {
  const name = path.basename(app);
  const archive = `${app}.tar.gz`;
  rmSync(archive, { force: true });
  rmSync(`${archive}.sig`, { force: true });
  // --numeric-owner: without the name of who built it, which tar otherwise writes with every file.
  run("tar", ["--numeric-owner", "-czf", archive, "-C", path.dirname(app), name], { env: { ...withoutKey, COPYFILE_DISABLE: "1" } });
  const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: withoutKey }).split("\n").filter(Boolean);
  const wrong = entries.filter((entry) => (entry !== `${name}/` && !entry.startsWith(`${name}/`)) || path.posix.basename(entry).startsWith("._"));
  if (wrong.length > 0) {
    fail(
      `${archive} can't be an update: the updater would unpack ${wrong.slice(0, 3).join(", ")} outside the app or into it, and break its signature.\n` +
        `Every entry has to be inside ${name}/ and none may be a "._" file. Remove such files from the app and build again; the archive is made\n` +
        "with the tar on PATH, which should be macOS's own (/usr/bin/tar).",
    );
  }
  // `tauri build` takes the key's file or its text in TAURI_SIGNING_PRIVATE_KEY; `signer sign`
  // takes only the text there, and a file with -f. The version goes in the signature, as
  // `tauri build` puts it in the others', so an update can't be passed off as another version.
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY.trim();
  const env = { ...process.env };
  const args = ["tauri", "signer", "sign", "--app-version", version];
  if (existsSync(key)) {
    delete env.TAURI_SIGNING_PRIVATE_KEY;
    args.push("--private-key-path", key);
  }
  run("cargo", [...args, archive], { env });
  return signed(archive);
}
const said = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
};

const shape = process.argv[2] ?? "store";
if (!Object.hasOwn(TARGETS, shape)) fail(`"${shape}" isn't a shape this builds. Use: pnpm desktop:app [store|cask|windows|linux]`);
const windows = shape === "windows";
const linux = shape === "linux";
const options = process.argv.slice(3);
const compileOnly = options.includes("--compile-only");
const dmg = options.includes("--dmg");
if (options.some((option) => option !== "--compile-only" && option !== "--dmg")) fail(`"${options.join(" ")}" isn't something this takes. After the shape, only --compile-only or --dmg.`);
if (dmg && shape !== "cask") fail("--dmg is for the Mac's app outside the App Store: pnpm desktop:app cask --dmg.");
if (compileOnly && !windows && !linux) fail("--compile-only is for Windows' and Linux's builds, which CI keeps compiled on main: pnpm desktop:app windows --compile-only, or linux.");
if (windows) {
  if (platform() === "win32") fail("Windows' installer is built on Linux here (or on a Mac), by cross-compiling: building on Windows itself isn't set up. Use the CI job, or a Linux machine (README step 15).");
} else if (linux) {
  if (platform() !== "linux" || arch() !== "x64") fail("Linux's packages are built on Linux on Intel's or AMD's chips (x86_64), with the Node for it. Use the CI job, or such a Linux machine (README step 15).");
} else if (platform() !== "darwin" || arch() !== "arm64") {
  fail("The Mac's app is built on a Mac with Apple's own chip: Apple's signing tools only exist there, and the Node it carries is that Mac's. For Windows' installer and Linux's packages, on Linux: pnpm desktop:app windows, or linux.");
}
const target = TARGETS[shape];
const updates = UPDATES.has(shape);
const config = JSON.parse(readFileSync(path.join(tauri, "tauri.conf.json"), "utf8"));
const { productName } = config;
const { version } = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
/** The shell's `updater` feature, for the shapes that update themselves. */
const features = updates ? ["--features", "updater"] : [];

if (!said("cargo", ["--version"])) fail("Rust isn't installed here (no cargo). Install it from https://rustup.rs, then run this again.");
const cli = said("cargo", ["tauri", "--version"]);
if (cli !== `tauri-cli ${TAURI_CLI}`) {
  fail(`Tauri's command line ${cli ? `is ${cli.replace("tauri-cli ", "")} here` : "isn't installed here"}, and the app is built with ${TAURI_CLI}. Install it with:\n  cargo install tauri-cli --version ${TAURI_CLI} --locked`);
}
if (windows) {
  // Asked rather than looked up in cargo's own list: CI downloads it ready-made.
  const xwin = said("cargo-xwin", ["--version"])?.match(/\b(\d+\.\d+\.\d+)\b/)?.[1];
  if (xwin !== CARGO_XWIN) {
    fail(`cargo-xwin ${xwin ? `is ${xwin} here` : "isn't installed here"}, and Windows' installer is built with ${CARGO_XWIN}. Install it with:\n  cargo install cargo-xwin --version ${CARGO_XWIN} --locked`);
  }
  if (!said("rustup", ["target", "list", "--installed"])?.split("\n").includes(target)) fail(`Rust can't build for Windows here yet. Add it with:\n  rustup target add ${target}`);
  // Looked for on PATH rather than run: not every one of them answers a --version.
  const onPath = (command) => (process.env.PATH ?? "").split(path.delimiter).some((folder) => folder && existsSync(path.join(folder, command)));
  const missing = [
    ["makensis", "NSIS, which makes the installer"],
    // cargo-xwin names a link to it clang-cl, Windows' C compiler, in its own folder.
    ["clang", "clang, LLVM's C compiler"],
    ["lld-link", "lld-link, LLVM's linker for Windows programs"],
    ["llvm-rc", "llvm-rc, which puts the icon in the program"],
    ["unzip", "unzip, for Node's Windows archive"],
  ].filter(([command]) => !onPath(command));
  if (missing.length > 0) {
    fail(
      `Building for Windows needs these, which aren't on PATH: ${missing.map(([, what]) => what).join("; ")}.\n` +
        "On Ubuntu: sudo apt-get install nsis clang lld llvm unzip, then put LLVM's own folder (/usr/lib/llvm-<version>/bin) on PATH.\n" +
        "On a Mac: brew install nsis llvm lld, then put their bin folders on PATH.",
    );
  }
}
// The .deb carries the repository key's public half, for the apt repository its postinst offers
// to add (linux/postinst; PLAN.md M27, step 9e).
if (linux && !existsSync(path.join(here, "linux/repository.asc"))) {
  fail(
    "The .deb carries the public half of sluis's repository key, for apt, and apps/desktop/shell/linux/repository.asc\n" +
      "isn't there yet. Make the repository key first: README step 17.",
  );
}
if (linux && !said("pkg-config", ["--modversion", "webkit2gtk-4.1"])) {
  fail(
    "Building for Linux needs WebKitGTK 4.1 and GTK's headers, which pkg-config doesn't find here.\n" +
      "On Ubuntu or Debian: sudo apt-get install build-essential pkg-config file libwebkit2gtk-4.1-dev libxdo-dev librsvg2-dev",
  );
}

if (updates && !compileOnly) {
  // Before anything is built, on the right machine with the right tools: without the key the
  // build would fail at its very end. Tauri signs while it bundles, which --compile-only skips.
  if (!config.plugins?.updater?.pubkey) {
    fail(
      "This shape updates itself, and the app checks each update against the update key's public half, which isn't in\n" +
        "apps/desktop/shell/src-tauri/tauri.conf.json yet (plugins.updater.pubkey). Make the update key first: README step 16." +
        (shape === "cask" ? "\nThe Mac App Store's shape doesn't update itself and needs no key: pnpm desktop:app" : ""),
    );
  }
  // On the Mac, where the key is kept (README step 16), what the environment doesn't set.
  if (platform() === "darwin") {
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() && existsSync(MAC_UPDATE_KEY)) process.env.TAURI_SIGNING_PRIVATE_KEY = MAC_UPDATE_KEY;
    if (process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD === undefined) {
      const password = said("security", ["find-generic-password", "-s", MAC_UPDATE_KEY_PASSWORD, "-w"]);
      if (password) process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = password;
    }
  }
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
    fail(
      "This shape's updates are signed with the update key, and TAURI_SIGNING_PRIVATE_KEY isn't set. Set it to the key's file\n" +
        "(or its text), and TAURI_SIGNING_PRIVATE_KEY_PASSWORD to its password, or Tauri asks for it: README step 16.\n" +
        (platform() === "darwin"
          ? `On a Mac it's found without them at ${MAC_UPDATE_KEY}, with its password in the login Keychain as "${MAC_UPDATE_KEY_PASSWORD}".`
          : "In CI both come from the repository's Actions secrets."),
    );
  }
}
/** The certificate the Mac's app is signed with; none is an ad hoc signature. */
const identity = dmg ? developerId(withoutKey, fail) : process.env.SIGN_IDENTITY;

step("The web build and the backend");
run("pnpm", ["--filter", "@planner/web", "build"], { cwd: repo, env: withoutKey });
run("pnpm", ["--filter", "@planner/desktop", "build"], { cwd: repo, env: withoutKey });

step(`Node ${NODE.version}, for inside the app`);
const node = path.join(tauri, "binaries", `sluis-node-${target}${windows ? ".exe" : ""}`);
/** Node's own LICENSE from the same archive, for the notices: it lists the libraries inside Node. */
const nodeLicense = path.join(tauri, "binaries", `sluis-node-${target}.LICENSE`);
// Windows' Node doesn't run here, so it's fetched again each time rather than asked its version.
if (!windows && existsSync(nodeLicense) && said(node, ["--version"]) === `v${NODE.version}`) {
  console.log(`Already here: ${path.relative(repo, node)}`);
} else {
  const { file, archive: kind, inside, sha256 } = NODE[target];
  const url = `https://nodejs.org/dist/v${NODE.version}/${file}.${kind}`;
  console.log(`Downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) fail(`nodejs.org answered ${response.status} for ${url}. Try again later, or check that the version still exists there.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== sha256) fail(`What ${url} sent isn't the file this build expects: its SHA-256 is ${got}, not ${sha256}. Nothing of it was kept.`);
  const scratch = mkdtempSync(path.join(tauri, ".node-"));
  try {
    const archive = path.join(scratch, `${file}.${kind}`);
    writeFileSync(archive, bytes);
    if (kind === "zip") run("unzip", ["-q", archive, `${file}/${inside}`, `${file}/LICENSE`, "-d", scratch], { env: withoutKey });
    else run("tar", ["-xzf", archive, "-C", scratch, `${file}/${inside}`, `${file}/LICENSE`], { env: withoutKey });
    mkdirSync(path.dirname(node), { recursive: true });
    renameSync(path.join(scratch, file, inside), node);
    renameSync(path.join(scratch, file, "LICENSE"), nodeLicense);
    chmodSync(node, 0o755);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log(`Checked against its SHA-256 and put in ${path.relative(repo, node)}`);
}
if (platform() === "darwin" && !windows) {
  // macOS refuses to open an app on a system older than the app asks for, and says so. Asking for
  // less than Node needs would open the window there on a backend that may not start.
  const asks = config.bundle.macOS.minimumSystemVersion;
  const needs = said("vtool", ["-show-build", node])?.match(/\bminos (\S+)/)?.[1];
  if (!needs) fail(`Couldn't read which macOS ${path.relative(repo, node)} needs. vtool comes with Apple's command line tools: xcode-select --install.`);
  if (asks !== needs) {
    fail(
      `The Node inside the app needs macOS ${needs}, and the app asks for ${asks ?? "none"}. Set bundle.macOS.minimumSystemVersion in\n` +
        `apps/desktop/shell/src-tauri/tauri.conf.json to ${needs}, and the website's "macOS ${asks ?? "…"} or newer" (apps/website/src/get-sluis.tsx) too.`,
    );
  }
  console.log(`It needs macOS ${needs}, as the app says`);
}

step("The open-source notices");
// In the backend's folder, which every shape carries; Linux's three packages share it, so the
// AppImage's part is in the .deb's and the .rpm's too, marked as the AppImage's.
run("node", [path.join(repo, "scripts/notices.mjs"), path.join(repo, "apps/desktop/dist/THIRD-PARTY-NOTICES.txt"), "--target", target, "--node-license", nodeLicense, ...(linux ? ["--appimage"] : [])], {
  cwd: repo,
  env: withoutKey,
});

step("The shell's own tests");
if (windows) {
  // They'd be a Windows program, which doesn't run here. The Mac's build runs them.
  console.log("Not here: built for Windows, they'd only run on Windows. pnpm desktop:app on a Mac runs them.");
} else {
  // CI's checks have no Rust, so this is where they run: no app is built from a shell that fails them.
  run("cargo", ["test", "--release", "--locked", ...features], { cwd: tauri, env: withoutKey });
}

step("The shell");
if (compileOnly) {
  // The same compile as below, with --no-bundle for --bundles: tauri-cli (build.rs at 2.12.6)
  // compiles before it looks at the bundles, and signs only while bundling.
  run("cargo", ["tauri", "build", ...(windows ? ["--runner", "cargo-xwin", "--target", target] : []), "--no-bundle", ...features, "--config", UPDATE_FILES], { cwd: tauri, env: withoutKey });
  console.log("\nCompiled, and not bundled (--compile-only): no package made, nothing signed.");
} else if (windows) {
  forgetSignatures(path.join(tauri, "target", target, "release/bundle/nsis"));
  run("cargo", ["tauri", "build", "--runner", "cargo-xwin", "--target", target, "--bundles", "nsis", ...features, "--config", UPDATE_FILES], { cwd: tauri });
  const folder = path.join(tauri, "target", target, "release/bundle/nsis");
  const installer = existsSync(folder) ? readdirSync(folder).find((name) => name.endsWith("-setup.exe")) : undefined;
  if (!installer) fail(`Tauri finished, but there's no installer in ${folder}. Its output above says what it built.`);
  signed(path.join(folder, installer));
  console.log(
    `\nBuilt: ${path.join(folder, installer)}, with its update signature (.sig)\n` +
      "It isn't signed for Windows, so Windows warns before it runs it the first time. Nothing here has tried it on Windows.",
  );
} else if (linux) {
  // The AppImage carries GTK, WebKitGTK and what they load, from this machine; the .deb and .rpm
  // ask the system for them (CLAUDE.md, rule 5). Tauri fetches the AppImage's tools itself.
  const bundle = path.join(tauri, "target/release/bundle");
  forgetSignatures(...["deb", "rpm", "appimage"].map((folder) => path.join(bundle, folder)));
  run("cargo", ["tauri", "build", "--bundles", "deb,rpm,appimage", ...features, "--config", UPDATE_FILES], { cwd: tauri });
  const built = [
    ["deb", ".deb"],
    ["rpm", ".rpm"],
    ["appimage", ".AppImage"],
  ].map(([folder, ending]) => {
    const found = existsSync(path.join(bundle, folder)) ? readdirSync(path.join(bundle, folder)).find((name) => name.endsWith(ending)) : undefined;
    if (!found) fail(`Tauri finished, but there's no ${ending} in ${path.join(bundle, folder)}. Its output above says what it built.`);
    return signed(path.join(bundle, folder, found));
  });

  step("What the AppImage carries");
  checkAppImage(built[2], productName);
  console.log(
    `\nBuilt, each with its update signature (.sig):\n  ${built.join("\n  ")}\n` +
      "They aren't signed for a package manager. Nothing here has tried them on a Linux desktop.",
  );
} else {
  // An earlier build's disk image goes: one that's there is this build's, which `pnpm release mac` counts on.
  const images = path.join(tauri, "target/release/bundle/dmg");
  rmSync(images, { recursive: true, force: true });
  // The cask's update is made after sign.sh (macUpdate), so Tauri isn't asked for one.
  run("cargo", ["tauri", "build", "--bundles", "app", ...features], { cwd: tauri });
  const app = path.join(tauri, "target/release/bundle/macos", `${productName}.app`);
  if (!existsSync(app)) fail(`Tauri finished, but there's no app at ${app}. Its output above says what it built.`);
  const named = spawnSync("grep", ["-rlaF", homedir(), app], { encoding: "utf8", env: withoutKey }).stdout.trim();
  if (named) fail(`The app has this Mac's home folder in it, ${homedir()}, which says whose Mac it is:\n${named}\nFind what wrote it there; for Rust's packages that's --remap-path-prefix, in this file.`);

  step(`Signing it for the ${shape}`);
  run(path.join(here, "sign.sh"), [shape, app], { env: identity ? { ...withoutKey, SIGN_IDENTITY: identity } : withoutKey });

  if (dmg) {
    // Before the update is made, so that carries Apple's ticket too.
    step("Apple's notarizing, the app");
    notarizedApp(app, withoutKey, fail);
  }

  if (updates) {
    step("The update, from the app as signed");
    console.log(`Made: ${macUpdate(app, version)}, with its signature (.sig)`);
  }

  if (dmg) {
    step("The disk image, and Apple's notarizing of it");
    console.log(`Made: ${diskImage({ app, folder: images, name: productName, version, id: config.identifier, identity, env: withoutKey, fail })}`);
  }

  console.log(`\nBuilt: ${app}\nOpen it with:\n  open "${app}"`);
  if (!identity) console.log(`Its signature is ad hoc: it runs on this Mac only.${shape === "cask" ? " For other Macs: pnpm desktop:app cask --dmg." : " Set SIGN_IDENTITY to a certificate's name to sign it for others."}`);
}
