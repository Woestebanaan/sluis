# Updates

Looked up 2026-12-09, for PLAN.md M27, step 9, after "Can you create a plan to process/function
to upgrade the sluis application when a new version is available? take vscode as an example".
Quotes are from the pages linked, read that day. **Built**: steps 9a to 9e (the data folder across
versions, the plugin and its key, the shell looking, downloading and restarting, the page's part, and
the release), and an update was taken on Windows on 2026-12-11. Step 9f, trying it on each system, is
still open in `PLAN.md`. The code is in `docs/code-map.md`, in the
rows for the desktop app's shell and Updates on the page; what each step found is at the end of this
note.

## What VS Code does

From its own docs:

- **Four modes**, the setting `update.mode` (the `UpdateMode` policy):
  `default`, "Automatic checking for updates is enabled and runs in the background"; `start`,
  "Check for updates only when VS Code starts"; `manual`, "Automatic checking is disabled; users
  can manually check for updates"; `none`, "The built-in application updater is disabled,
  including manual checks". `default` is the default: to opt out, "configure the Update: Mode
  setting (update.mode) from default to none".
  <https://code.visualstudio.com/docs/enterprise/updates>, <https://code.visualstudio.com/docs/supporting/faq>
- **By hand**: "Help > Check for Updates on Windows and Linux, or Code > Check for Updates on
  macOS" (the enterprise page).
- **Windows**: the user installer "does not require administrator permissions. It installs under
  %LOCALAPPDATA%\Programs\Microsoft VS Code and provides the smoothest update experience"; the
  system installer's "In-product updates also require elevation"; from a ZIP, "update it manually
  for each release". <https://code.visualstudio.com/docs/setup/windows>
- **The Mac**: "supports auto-update when a new release is available. When VS Code prompts you for
  an update, accept the prompt to install the new version." And: "If VS Code doesn't update after
  restart, macOS might have set it under quarantine." <https://code.visualstudio.com/docs/setup/mac>
  Read again on 2026-12-09, for the Mac's question in step 9: the page offers "a downloadable disk
  image" and names neither Homebrew nor the Mac App Store, and VS Code isn't in the store.
  Homebrew's cask `visual-studio-code` has `"auto_updates": true`, so Homebrew leaves updating to
  the app, and downloads from `update.code.visualstudio.com`
  (<https://formulae.brew.sh/api/cask/visual-studio-code.json>). The updater is Electron's, which
  on the Mac "is built upon Squirrel.Mac", and "Your application must be signed for automatic
  updates on macOS" (<https://www.electronjs.org/docs/latest/api/auto-updater>). How Microsoft
  signs it isn't on these pages; that a downloaded app opens without a warning means Developer
  ID and notarizing.
- **Linux**: the app doesn't update its own package. "The .deb package prompts to install the apt
  repository and signing key, which enables auto-update through the system package manager"; for
  an RPM, "Auto-update does not work unless the repository is installed". The Snap: "the Snap
  daemon automatically updates VS Code in the background. VS Code shows an in-product update
  notification whenever a new update is available." <https://code.visualstudio.com/docs/setup/linux>
- **Channels**: "The Insiders build installs side by side to your stable VS Code install and has
  isolated settings, configurations, and extensions. The Insiders build is updated nightly."
- **Going back**: "uninstalling your current version and then installing the download provided at
  the top of a specific release notes page" (the enterprise page).

**Not in its docs**: what the update looks like on screen (the mark on the Manage gear, "Restart
to Update"), the release notes it opens on a new version's first start, how often it looks, and
what a look sends. Step 9 takes those from using VS Code, not from a page.

## What Tauri's updater does

`tauri-plugin-updater` 2.14.1, "Apache-2.0 OR MIT" (the workspace's `Cargo.toml`), needing Rust
1.94 or newer (the shell's is 1.100.1). <https://v2.tauri.app/plugin/updater/>,
<https://github.com/tauri-apps/plugins-workspace/tree/v2/plugins/updater>

- **What it updates**: on the Mac a `.app.tar.gz`, swapped for the installed `.app` in place; on
  Windows the NSIS installer or the `.msi`; on Linux the AppImage, and since its changelog's 2.1.0
  and 2.10.0 the `.deb` and `.rpm` too ("Updater plugin now supports all bundle types: Deb, Rpm and
  AppImage for Linux; NSiS, MSI for Windows"). How it installs a `.deb` or `.rpm` (`dpkg -i` or
  `rpm -U`, asking for an administrator with pkexec, else zenity or kdialog, else sudo in a
  terminal) was read from a summary of `src/updater.rs`, not line by line: to check before
  leaning on it.
- **A signature it can't do without**: "Tauri's updater needs a signature to verify that the update
  is from a trusted source. This cannot be disabled." The key pair comes from `tauri signer
  generate`; the public key goes in `tauri.conf.json` as text ("It cannot be a file path!"); the
  build signs with `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` from the
  environment (".env files do not work"). The format is minisign's (the plugin uses
  `minisign-verify`).
- **What a build makes**: with `bundle.createUpdaterArtifacts: true`, a `.sig` beside each file:
  `sluis.app.tar.gz` on the Mac, the `-setup.exe` on Windows, the AppImage on Linux.
- **Where it looks**: one or more addresses in the plugin's `endpoints`, tried in order, with
  `{{current_version}}`, `{{target}}`, `{{arch}}` and `{{bundle_type}}` filled in. "TLS is enforced
  in production mode." A static `latest.json` will do: `version`, `notes`, `pub_date`, and under
  `platforms` a `url` and a `signature` (the `.sig` file's text) per system, as `darwin-aarch64`,
  `windows-x86_64`, `linux-x86_64`. A key with the format after it (`linux-x86_64-appimage`,
  `-deb`, `-rpm`, `windows-x86_64-nsis`) is looked for first, then the one without: a bare
  `linux-x86_64` would also be taken by a `.deb`. A server that answers instead says 204 when
  there's nothing new. Headers can be added to the look and the download; that's the only way to
  log in somewhere.
- **GitHub**: its example address is `https://github.com/user/repo/releases/latest/download/latest.json`.
  Nothing about private repositories.
- **Windows ends the app itself**: "On Windows the application is automatically exited when the
  install step is executed due to a limitation of Windows installers." That's
  `std::process::exit(0)`, so the shell's own exit handler (`RunEvent::Exit`) doesn't run;
  `on_before_exit` on the plugin's builder runs just before. The installer's modes are `passive`
  (the default), `basicUi` and `quiet`.
- **Older versions**: only a newer version is taken, unless the app gives its own comparison
  (`version_comparator`, or `allowDowngrades` in its configuration since 2.12.0).
- **The Mac**: nothing on the page about signing, notarizing, `/Applications` or the sandbox. The
  source asks for an administrator when the app's folder isn't writable, and since 2.13.2 "a failed
  install no longer deletes the installed app".
- **Its Rust packages**: reqwest 0.13 (rustls with ring, the system's proxy), minisign-verify,
  semver, tempfile, infer, time, base64; zip on Windows, tar and flate2 on the Mac and Linux, osakit
  on the Mac, dirs on Linux. Not yet through `pnpm license:rust`.

## What that means for sluis

- **The Mac App Store's build can't have it**: "must use the Mac App Store to distribute updates;
  other update mechanisms are not allowed" (`desktop.md`, "The Mac App Store"). The cask's shape
  can. So the plugin is a Cargo feature the store's shape leaves off.
- **The repository is private**, and a private repository's release files need a token. The only
  place for one is a header the app sends, which would put the token in every copy of the app
  (hard rule 7). So the files an app updates from have to be somewhere public. Decided on
  2026-12-09: the code goes public, in a new repository without the history, and its releases
  are the place (PLAN.md M27, step 9). Not this repository made public: GitHub keeps a pull
  request's commits (`refs/pull/*` is read-only) and old commits by their hash after a rewrite,
  and removes only sensitive data on request
  (<https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository>).
- **On Windows, Node has to be stopped in `on_before_exit`**: the installer replaces
  `sluis-node.exe`, which Windows won't do while it runs, and the database has to be closed.
- **Nothing in VS Code's flow touches its data**; sluis's database is migrated by each new version
  on its first start, with no way back. PLAN.md M27, step 9, adds a copy before that and a refusal of a
  database a newer version migrated.

## The data folder across versions (9a), built 2026-12-09

**What drizzle's migrator does**, read in drizzle-orm 0.45.4's own code (`pg-core/dialect.js`,
`migrate`, and `migrator.js`, `readMigrationFiles`), since its docs don't say:

- It reads `meta/_journal.json` and runs the entries in the journal's order. A migration's
  `folderMillis` is the entry's `when`, and its hash is the SQL file's SHA-256.
- It keeps what ran in `drizzle.__drizzle_migrations` (`id`, `hash`, `created_at`), and
  `created_at` is that `when`, not the time it ran.
- It looks at the newest row alone (`order by created_at desc limit 1`) and runs every migration
  whose `when` is later, **all of them in one transaction**. So a stop halfway leaves the database
  as it was, and a database with a newer row than any it knows makes it run nothing and say
  nothing.

So sluis reads that table itself, before the migrator: a `when` later than the bundle's newest is
a newer sluis's database, and the migrations to run are those with a later `when` than the
table's newest, as drizzle decides.

**Tried with the built backend** (`apps/desktop/dist`, run with plain Node as the shell does): a
copy of it with the journal's last entry cut and `0.55.0` in its `package.json`, then this one,
on one folder. The older one wrote `version.json`; this one said "has a change to make … Keeping
a copy of the folder first", copied in 97 ms and migrated; the older one then stopped with the
refusal, and opened the copy once it had the data folder's name.

**How long the copy takes**, on this machine (ext4 on NVMe, which can't clone files, so every
byte is copied): the 20,000 generated items, 353 MB, in 175 and 185 ms, twice in a row. A copy
is made before the shell's 60-second wait for the backend ends, so a folder would need to be
tens of gigabytes to come near it. APFS (the Mac) and btrfs clone files instead
(`COPYFILE_FICLONE`), which takes no room until one of the two changes; ext4 and NTFS copy.

## What 9b found, building it

2026-12-09, from the source of `tauri-plugin-updater` 2.14.1 and `tauri-cli` 2.12.6 (their
crates on crates.io), and tried on this machine with a throwaway key in a scratch folder.

- **Which files Tauri signs**: with `bundle.createUpdaterArtifacts: true`, `tauri build` signs
  every NSIS installer, `.msi`, AppImage, `.deb` and `.rpm` it makes, and the Mac's
  `.app.tar.gz` (`sign_updaters` in the CLI's `bundle.rs`). Tried: a `.deb` and an `.rpm` of
  sluis, each with its `.sig`, built here against Debian 13's WebKitGTK.
- **It needs both halves of the key**: `plugins > updater` with `pubkey` in the configuration
  ("failed to get updater configuration: plugins > updater doesn't exist" otherwise), and
  `TAURI_SIGNING_PRIVATE_KEY`, the key's file or its text ("A public key has been found, but no
  private key"). A key that doesn't match the public one is only a warning, so the build can't be
  trusted to catch it. The password comes from `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; without it
  Tauri asks for it when there's a terminal, and takes an empty one when there isn't (CI).
- **The version is in the signature**: the trusted comment reads
  `timestamp:…	file:sluis_0.56.0_amd64.deb	version:0.56.0`. With `requireSignedVersion` the plugin
  takes an update only when the version `latest.json` announces is the one signed, so an old
  release can't be passed off as a new one. Every sluis release is signed this way from the
  start, so 9c can turn it on. `cargo tauri signer sign` puts it in with `--app-version`.
- **Checked with the plugin's own verifier**: `minisign-verify` 0.3.0, decoding both halves as
  the plugin does, took each `.sig` and refused the file with one byte added.
- **Its `zip` part isn't needed**: it unpacks zipped installers and gzipped AppImages, the
  `v1Compatible` artifacts. With `createUpdaterArtifacts: true` the update is the installer and
  the AppImage themselves. The Mac's `.tar.gz` is unpacked with `tar` and `flate2`, which the
  plugin always has there. So the shell takes `rustls-tls` and `system-proxy` alone: 47 more Rust
  packages on the four targets, all on rule 5's first list.
- **The Mac's update has to be made after `sign.sh`**: Tauri makes `sluis.app.tar.gz` while it
  bundles, before `sign.sh` signs the app for its shape, so Tauri's copy holds the app as Tauri
  signed it. `build.mjs` makes it again from the signed app. The plugin drops the first folder of
  every entry and unpacks the rest as the new app, so every entry has to be inside `sluis.app/`.
  None may be one of the `._` files macOS's `tar` adds for extended attributes: they'd land in the
  app and break its signature, hence `COPYFILE_DISABLE=1`. Tried on Linux with a stand-in app;
  on the Mac it's still to try.
- **The plugin can't start without its key**: `pubkey` has no default in its configuration, so
  an app built with the plugin and without `plugins > updater` would stop at its start. That's
  one reason the shapes that update themselves refuse to build without the key.

## What 9c found, building it

2026-12-09, from the source of `tauri` 2.12.7, `tauri-utils` 2.10.4, `tauri-build` 2.7.6 and
`tauri-plugin-updater` 2.14.1 (their crates on crates.io), and from sluis's own stop.

- **The stop cut an apply off.** `closeServer` called `closeAllConnections` before `close`, so an
  apply talking to a tool lost its answer mid-way, and the shell killed Node after 10 seconds
  while pg-boss's graceful stop allows 30. Now the backend counts the changes under way
  (`apps/desktop/src/writes.ts`) and lets them finish first, and the shell waits 75 seconds.
- **How a program knows its package**: Tauri's bundler writes the kind into each package's
  program (`__TAURI_BUNDLE_TYPE`, read by `tauri::utils::platform::bundle_type()`): `.deb`,
  `.rpm`, AppImage, NSIS, `.msi`. A program it didn't bundle says nothing on Linux and Windows,
  and `App` on a Mac whatever it is, so on a Mac the shell checks that it's inside
  `<name>.app/Contents/MacOS`. The plugin installs by the same mark: `dpkg`/`rpm` for a `.deb`
  or `.rpm`, the file in `APPIMAGE` replaced otherwise on Linux. The AppImage it replaces is
  `tauri::utils::platform::current_exe()`, which is `APPIMAGE` when that's set.
- **Which entry of `latest.json` a copy takes**: `<os>-<arch>-<installer>` first, then
  `<os>-<arch>`, unless the updater is given a `target`. So a `.deb` finds nothing in a manifest
  with only `linux-x86_64-appimage` and fails (`TargetsNotFound`); the shell gives a `.deb` or
  `.rpm` the AppImage's entry as its target, only to read the version, and never downloads it.
- **What it can't do without**: an `.AppImage.tar.gz` (the `v1Compatible` artifact) needs the
  `zip` part, which the shell leaves out; `createUpdaterArtifacts: true` signs the AppImage
  itself, which is what it gets. An endpoint that isn't `https` is refused when the
  configuration is read, unless `dangerousInsecureTransportProtocol`.
- **Windows**: `install` writes the installer to a temporary file, runs `on_before_exit`, starts
  it with `ShellExecuteW` (`/P /R /UPDATE` for NSIS in the passive mode, and the app's arguments
  to start it again), then `std::process::exit(0)`. Nothing after it runs: not `RunEvent::Exit`.
- **The restart**: `AppHandle::request_restart()` marks the exit as a restart and asks the event
  loop to end, so `RunEvent::Exit` runs, then Tauri's clean-up, then `tauri::process::restart`.
  `restart()` called on the main thread skips the events. The shell stops Node itself before it
  installs, so the exit finds nothing left to stop.
- **The page's way in**: with an app manifest (`tauri_build::AppManifest::commands` in
  `build.rs`) each of the app's commands gets `allow-<command>` and `deny-<command>`, and every
  command of the app's then needs a capability; a page that isn't local needs one in any case
  (`tauri/src/webview/mod.rs`). So the page reaches the four, and nothing else of the shell's,
  from the app's own address only.
- **Hono's `mount` and @hono/node-server**: `mount` copies the request with
  `new Request(url, request)`, which fails on @hono/node-server's own request under Node 26
  (`TypeError: Illegal invocation`, undici's brand check on `duplex`). Mounted at `/` there's
  nothing to take off the path, so `{ replaceRequest: false }` passes it on as it came.

## What 9e found

Looked up and tried on 2026-12-09, for the release (PLAN.md M27, step 9e).

**VS Code on Linux** (<https://code.visualstudio.com/docs/setup/linux>):

- Its `.deb` asks whether to add Microsoft's apt repository, a debconf question
  (`code/add-microsoft-repo`), and adds it when nothing can ask. A repository already in apt's
  sources is left alone. The source is in deb822 form, `Signed-By` a keyring in
  `/usr/share/keyrings`.
  Its postinst: <https://github.com/microsoft/vscode/blob/main/resources/linux/debian/postinst.template>
- Its `.rpm` adds nothing: the docs give `rpm --import` and a `.repo` file to write by hand. "Auto-update
  does not work unless the repository is installed."

**Tauri's packages** (<https://v2.tauri.app/reference/config/>):

- `bundle.linux.deb` and `bundle.linux.rpm` take `preInstallScript`, `postInstallScript`,
  `preRemoveScript`, `postRemoveScript` and `files` (destination: source).
- Neither has a place for debconf's templates. So the templates come with the package's files
  (`/usr/share/sluis/debconf.templates`), and the postinst loads them with debconf's
  `X_LOADTEMPLATEFILE` (`db_x_loadtemplatefile`, in `/usr/share/debconf/confmodule` and
  `Debconf/ConfModule.pm`).
- A `.deb` built here with Tauri 2.12.6 has the postinst and postrm (mode 755), the two files, and
  `debconf (>= 0.5) | debconf-2.0` among its `Depends`.
- **Tried without root**: debconf honours `DPKG_ROOT`. It reads `$DPKG_ROOT/etc/debconf.conf`, and
  a File database's path is taken inside that root.
- So the postinst ran in a root of its own, under debconf's noninteractive frontend:
  - it added the source and the key;
  - "no" added nothing;
  - a source added by hand was left alone;
  - a remove kept both;
  - a purge took both away, and the answer.

**Where the repositories are served** (the research is in the 9e questionnaire's answers, PLAN.md):

- GitHub Pages: a site of at most 1 GB, with a soft limit of 100 GB a month
  (<https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits>).
- apt's `Filename` is a path inside the repository
  (<https://wiki.debian.org/DebianRepository/Format>), so the packages are on Pages, not only on
  the releases.
- So `scripts/repositories.mjs` makes the site whole from the last three releases each time: about
  400 MB, with nothing kept between runs.

**Signing, tried here**: Debian's `apt-utils`, `createrepo-c` and `rpm` packages, unpacked in the scratchpad, made a
site from a real `.deb` and `.rpm` and a throwaway RSA key:

- **apt 3.0.4** read the deb822 source the postinst writes, with an armored `.asc` in `Signed-By`, and
  offered sluis 0.56.0 from it.
- **With another key** it refused the repository: "OpenPGP signature verification failed … is not
  signed".
- **`rpmkeys --checksig`** on the signed `.rpm`: "SIGNATURES NOT OK" until the key was imported,
  then "digests signatures OK".
- **`gpgv`** on `repomd.xml.asc`: a good signature.
- **Not tried: dnf itself**, which this Debian box doesn't have.
- **dnf's options**: `gpgcheck` checks packages and `repo_gpgcheck` the metadata
  (<https://dnf.readthedocs.io/en/latest/conf_ref.html>). `sluis.repo` turns both on.

These tools run only in CI and don't ship: `apt-utils` (GPL-2.0-or-later), `createrepo_c` (GPL-2.0), `rpm`
(GPL and LGPL), GnuPG.

**The runners**:

- GitHub's "Secure use" reference says: "self-hosted runners should almost never be used for public
  repositories on GitHub, because any user can open pull requests against the repository and
  compromise the environment" (<https://docs.github.com/en/actions/reference/security/secure-use>).
- Its billing page says: "The use of standard GitHub-hosted runners is free: … In public
  repositories"
  (<https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions>).
- So every workflow is on `ubuntu-24.04`.
- **To watch on the first run**: the AppImage's check holds its libraries to
  `appimage-libraries.json`, which was recorded on the cluster's runner. GitHub's image has more
  installed, and the GTK plugin may carry a loader more.

**The notices**:

- 445 npm packages for the bundles' apps and 322 Rust packages for Linux.
- 8 npm packages and 6 Rust packages ship no license file. They get their license's standard text
  from SPDX (<https://github.com/spdx/license-list-data/tree/main/text>), under their authors'
  names. Apache-2.0's is the repository's own `LICENSE`, which is Apache's file as it is.
- Identical texts are printed once: 376 different texts for those 767 packages.
- **The AppImage runtime**, the program at the start of the AppImage, is type2-runtime, under MIT.
  Its LICENSE lists what it links in statically: musl libc, libfuse (LGPL 2.1), squashfuse,
  libzstd and zlib (<https://github.com/AppImage/type2-runtime/blob/main/LICENSE>).
  - Those texts, fetched that day, are in `scripts/license-texts/appimage-runtime.txt`.
  - **For me to look at**: rule 5's second list names the system libraries the AppImage copies
    from the build machine. The runtime isn't one of those: Tauri's tools download it.
- **Ubuntu's source** for each package the AppImage carries is named by its source package and
  version, at `https://launchpad.net/ubuntu/+source/<source>/<version>`, where Launchpad keeps every
  published version.

**The release**:

- **download-artifact** v8 reads what upload-artifact v7 makes ("direct uploads", its v8 release
  notes), so the release job takes v8.0.2.
- **gh** finds a draft release by its tag for `view`, `upload` and `download`.
- **An `.rpm` signed for dnf** isn't the file Tauri signed for the updater. No one updates from
  an `.rpm` with Tauri's updater, so its `.sig` isn't published, and nor is the `.deb`'s.

**The Mac's container**:

- The store's shape is sandboxed: its home folder is the container, so the container's path,
  seen from inside, doesn't exist and nothing moves.
- The cask's isn't sandboxed: its first start renames `data` and `data-before-*` into
  `~/Library/Application Support/cloud.smeding.sluis`, the data last.
- Since macOS 14, another app's container may need a yes first (an ad hoc signature changes with
  every build).
- What runs on the Mac alone was type-checked on Linux by widening its `cfg` for one build. A
  crate needs Apple's C tools, so a check for Apple's target can't run here.
