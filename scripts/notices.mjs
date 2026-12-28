#!/usr/bin/env node
/**
 * The open-source notices each bundle of the desktop app carries (PLAN.md M27, step 9e;
 * docs/notes/updates.md, "What 9e found"): one text file, THIRD-PARTY-NOTICES.txt, with the
 * license of everything inside the app that others wrote. `pnpm desktop:app` writes it into the
 * backend's folder (apps/desktop/dist) before Tauri packs that, so every shape has it: inside the
 * Mac's app, in Windows' install folder and in Linux's /usr/lib/sluis/backend.
 *
 *   node scripts/notices.mjs <file> --target <Rust's name for the system> --node-license <file> [--appimage]
 *
 * In order:
 *   1. sluis's own license, Apache-2.0 (LICENSE)
 *   2. Node, which the app carries: the LICENSE in nodejs.org's archive, which lists what's in Node
 *   3. the npm packages in the web build and the backend: the production dependencies of the apps
 *      they're made from (pnpm licenses list), so a few more than are bundled
 *   4. the shell's Rust packages for that system, every feature on (cargo metadata)
 *   5. with --appimage, what only the AppImage carries: its runtime (license-texts/appimage-runtime.txt)
 *      and the Ubuntu packages appimage-libraries.json records, each with its copyright file from
 *      the build machine, where Ubuntu publishes its source, and the offer of that source
 *
 * Each package's own files are used: LICENSE, COPYING, NOTICE and the like. One that has none
 * gets its license's standard text from scripts/license-texts, under its author's name; a license
 * without a text there stops the build, with what to add. A text many packages share is printed
 * once, under all their names.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const texts = path.join(repo, "scripts/license-texts");
const shell = path.join(repo, "apps/desktop/shell");
/** The apps the web build and the backend are made from; the backend imports the api's and the worker's code. */
const BUNDLED = ["@planner/web", "@planner/desktop", "@planner/api", "@planner/worker", "@planner/agent"];
/** Where sluis's issues are, for the offer of the AppImage's sources. */
const ISSUES = "https://github.com/smeding-cloud/sluis/issues";
const LICENSE_FILE = /^(licen[cs]e|copying|notice|copyright|unlicense)([-._].*)?$/i;
const RULE = "=".repeat(80);

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

/** A package's own license files, read; none when it ships none. */
function ownTexts(folder) {
  return readdirSync(folder)
    .filter((name) => LICENSE_FILE.test(name) && statSync(path.join(folder, name)).isFile())
    .sort()
    .map((name) => readFileSync(path.join(folder, name), "utf8"));
}

/**
 * The standard text of a license from license-texts, for a package that ships none of its own: the
 * first license the expression names that has one ("Apache-2.0 OR MIT" takes Apache-2.0's), with
 * its copyright line naming the package's authors.
 */
function standardText(expression, holders, what) {
  for (const id of expression.match(/[A-Za-z0-9.+-]+/g) ?? []) {
    if (id === "OR" || id === "AND" || id === "WITH") continue;
    const file = id === "Apache-2.0" ? path.join(repo, "LICENSE") : path.join(texts, `${id}.txt`);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8").replace(/^Copyright (\(c\) )?<year> <[^>]+>\.?[ \t]*$/m, `Copyright (c) ${holders}`);
    return `${what} ships no license file of its own; this is ${id}'s standard text, as its package says it is under ${expression}.\n\n${text}`;
  }
  fail(`${what} ships no license file of its own, and scripts/license-texts has no standard text for its license (${expression}). Add that license's text there, from https://github.com/spdx/license-list-data/tree/main/text, and build again.`);
}

/** Who holds a package's copyright, from its manifest's author (npm) or authors (Rust), without addresses. */
const holdersOf = (authors, name) => {
  const names = [authors]
    .flat()
    .map((author) => (typeof author === "object" && author !== null ? author.name : author))
    .filter((author) => typeof author === "string" && author.trim())
    .map((author) => author.replace(/\s*[<(].*?[>)]\s*/g, " ").trim());
  return names.length > 0 ? names.join(", ") : `the authors of ${name}`;
};

/** The npm packages, as `{ name, version, license, texts }`. */
function npmPackages() {
  const args = [...BUNDLED.flatMap((name) => ["--filter", `${name}...`]), "licenses", "list", "--json", "--prod"];
  const listing = JSON.parse(execFileSync("pnpm", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  const found = new Map();
  for (const [license, packages] of Object.entries(listing)) {
    for (const { name, versions, paths, author } of packages) {
      if (name.startsWith("@planner/")) continue;
      paths.forEach((folder, index) => {
        const version = versions[index] ?? versions[0];
        const what = `${name} ${version}`;
        const own = ownTexts(folder);
        found.set(what, { name, version, license, texts: own.length > 0 ? own : [standardText(license, holdersOf(author, name), what)] });
      });
    }
  }
  return [...found.values()];
}

/** The shell's Rust packages for one system, with every feature on. */
function rustPackages(target) {
  const output = execFileSync(
    "cargo",
    ["metadata", "--format-version", "1", "--locked", "--all-features", "--filter-platform", target, "--manifest-path", path.join(shell, "src-tauri/Cargo.toml")],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
  );
  const metadata = JSON.parse(output);
  const used = new Set(metadata.resolve.nodes.map((node) => node.id));
  return metadata.packages
    .filter((pkg) => used.has(pkg.id) && pkg.source !== null)
    .map((pkg) => {
      const what = `${pkg.name} ${pkg.version}`;
      const own = ownTexts(path.dirname(pkg.manifest_path));
      return { name: pkg.name, version: pkg.version, license: pkg.license ?? "", texts: own.length > 0 ? own : [standardText(pkg.license ?? "", holdersOf(pkg.authors, pkg.name), what)] };
    });
}

/** The Ubuntu packages the AppImage carries, each with its copyright file and the source it was built from. */
function ubuntuPackages() {
  const { packages } = JSON.parse(readFileSync(path.join(shell, "appimage-libraries.json"), "utf8"));
  let answer;
  try {
    answer = execFileSync("dpkg-query", ["--show", "--showformat=${Package}\t${Version}\t${source:Package}\t${source:Version}\n", ...packages.map((entry) => entry.package)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    fail(`dpkg couldn't say which Ubuntu packages the AppImage carries:\n${error.stderr ?? error.message}\nBuild Linux's packages on the Ubuntu they're recorded from, as CI does.`);
  }
  const installed = new Map(answer.trim().split("\n").map((line) => line.split("\t")).map(([name, version, source, sourceVersion]) => [name, { version, source, sourceVersion }]));
  return packages.map(({ package: name, license }) => {
    const found = installed.get(name);
    if (!found) fail(`${name}, which the AppImage carries, isn't installed here, so its copyright file can't be copied. Install it, as CI's build does.`);
    const copyright = path.join("/usr/share/doc", name, "copyright");
    if (!existsSync(copyright)) fail(`${name} has no ${copyright}, which the notices copy. Ubuntu's packages all have one: check that ${name} is installed whole.`);
    return { name, version: found.version, license, source: found.source, sourceVersion: found.sourceVersion, texts: [readFileSync(copyright, "utf8")] };
  });
}

/**
 * A group's packages listed, then each different text once, under the names of every package
 * that has it. Texts are told apart by their words, not their spacing.
 */
function group(title, about, packages, line = (pkg) => `  ${pkg.name} ${pkg.version} (${pkg.license})`) {
  const sorted = [...packages].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  const shared = new Map();
  for (const pkg of sorted) {
    for (const text of pkg.texts) {
      const key = text.replace(/\s+/g, " ").trim();
      const entry = shared.get(key) ?? { text: text.trimEnd(), users: [] };
      entry.users.push(`${pkg.name} ${pkg.version}`);
      shared.set(key, entry);
    }
  }
  const parts = [`${RULE}\n${title}\n${RULE}\n\n${about}\n\n${sorted.map(line).join("\n")}`];
  for (const { text, users } of shared.values()) parts.push(`${"-".repeat(80)}\n${users.join(", ")}:\n\n${text}`);
  return parts.join("\n\n");
}

function notices({ target, nodeLicense, appimage }) {
  const { version } = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
  const npm = npmPackages();
  const rust = rustPackages(target);
  const parts = [
    `sluis ${version}: its license, and those of the open-source software inside it\n\n` +
      "sluis is under the Apache License 2.0, which follows first. It carries Node, and packages\n" +
      "from npm and from Rust's crates.io, each under its own license, which follow after it" +
      (appimage ? ",\nand the AppImage carries system libraries from Ubuntu as well, with the offer of their source at the end." : ".") +
      "\nWritten by scripts/notices.mjs when this copy was built.",
    `${RULE}\nsluis\n${RULE}\n\n${readFileSync(path.join(repo, "LICENSE"), "utf8").trimEnd()}`,
    `${RULE}\nNode.js, the program sluis's backend runs on\n${RULE}\n\nIts LICENSE, from nodejs.org's archive for this version, which lists the libraries inside Node.\n\n${readFileSync(nodeLicense, "utf8").trimEnd()}`,
    group("Packages from npm", `In the window's pages and the backend: ${npm.length} packages, with the license each says it's under.`, npm),
    group(`Rust's packages, from crates.io`, `In the app around the window, built for ${target}: ${rust.length} packages, with the license each says it's under.`, rust),
  ];
  if (appimage) {
    const ubuntu = ubuntuPackages();
    parts.push(`${RULE}\nIn the AppImage only\n${RULE}\n\n${readFileSync(path.join(texts, "appimage-runtime.txt"), "utf8").trimEnd()}`);
    parts.push(
      group(
        "Ubuntu's libraries, in the AppImage only",
        "GTK, WebKitGTK and what they load, copied unchanged from the Ubuntu the AppImage was built on. The .deb\n" +
          "and the .rpm don't carry them: they use the system's own. Each package's copyright file follows its\n" +
          "list, as Ubuntu ships it, with every license in its source; the license in brackets is its library's own.",
        ubuntu,
        (pkg) => `  ${pkg.name} ${pkg.version} (${pkg.license}), from Ubuntu's source package ${pkg.source} ${pkg.sourceVersion}`,
      ),
    );
    const sources = [...new Map(ubuntu.map((pkg) => [`${pkg.source} ${pkg.sourceVersion}`, pkg])).values()].sort((a, b) => a.source.localeCompare(b.source));
    parts.push(
      `${RULE}\nThe source of the AppImage's libraries\n${RULE}\n\n` +
        "Many of the libraries above are under the GNU LGPL or GPL, which give you the right to their source.\n" +
        "Ubuntu publishes the source of each, at the exact version in this AppImage, at the address beside it.\n" +
        "The runtime's source, and that of what it links in, is at https://github.com/AppImage/type2-runtime.\n" +
        `If an address no longer has it, ask for it at ${ISSUES} within three years of\n` +
        "this release, and you'll be sent the source, for no more than what sending it costs.\n\n" +
        sources.map((pkg) => `  ${pkg.source} ${pkg.sourceVersion}: https://launchpad.net/ubuntu/+source/${pkg.source}/${encodeURIComponent(pkg.sourceVersion)}`).join("\n"),
    );
  }
  return { text: `${parts.join("\n\n\n")}\n`, counts: { npm: npm.length, rust: rust.length } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, ...rest] = process.argv.slice(2);
  const option = (name) => {
    const at = rest.indexOf(name);
    return at >= 0 ? rest[at + 1] : undefined;
  };
  const target = option("--target");
  const nodeLicense = option("--node-license");
  if (!out || !target || !nodeLicense) fail("Usage: node scripts/notices.mjs <file> --target <Rust's name for the system> --node-license <Node's LICENSE> [--appimage]");
  if (!existsSync(nodeLicense)) fail(`Node's license isn't at ${nodeLicense}. pnpm desktop:app takes it from nodejs.org's archive with Node itself.`);
  const { text, counts } = notices({ target, nodeLicense, appimage: rest.includes("--appimage") });
  writeFileSync(out, text);
  console.log(`Wrote ${path.relative(process.cwd(), out)}: ${counts.npm} npm packages and ${counts.rust} Rust packages${rest.includes("--appimage") ? ", and the AppImage's libraries" : ""}, ${(text.length / 1024 / 1024).toFixed(1)} MB.`);
}
