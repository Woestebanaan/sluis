# The product page

What sluis is and where to get it, on one page, and twelve guides to using it on another
(`guides.html`), with recordings of the app itself (`PLAN.md`, section 15, "The product page"). It's at
<https://smeding-cloud.github.io/sluis/>, on GitHub Pages, beside the apt and dnf repositories.

```bash
pnpm --filter @planner/website dev       # at localhost:5174
pnpm --filter @planner/website build     # plain files in dist/, which run from any folder of a web server
```

## The recordings

`public/clips` has a silent WebM and a still of each. `scripts/record.mjs` makes them: it opens the
web app on the browser tests' sample data and scripted model, and does in it what each clip shows,
with a pointer drawn in. Record them again when what they show changes, and look at each after.

1. Start the browser tests' four servers, as `webServer` in `apps/web/playwright.config.ts` has
   them: the api on 18080, the scripted model on 18099, the agent on 18090 and the built web app
   on 14173, each with its environment.
2. Record, with an ffmpeg that has `libvpx-vp9` and `libwebp`. All fourteen take about eleven minutes.

   ```bash
   pnpm --filter @planner/website record                  # all of them
   pnpm --filter @planner/website record graph plan       # only these
   ```

   `FFMPEG` names ffmpeg when it isn't on the path, and `CHROMIUM` a browser other than
   Playwright's own.

## Publishing it

`.github/workflows/repositories.yml` builds it and puts it on Pages with the apt and dnf repositories, as one site:
Pages has one for each repository. It runs when a release is published, from that release's tag, so the pages say
what that version does. To publish a change before then: on GitHub, **Actions**, **Website, apt and dnf**, **Run
workflow**, on `main`. A push alone publishes nothing.

The repositories have `apt/`, `rpm/` and `sluis.asc` there, which every Linux copy reads: the workflow stops when the
website has a file by one of those names.

## Before it's published again

- Its words have to be true of the version it links to, the latest release: publishing one builds the
  pages from its tag. They're those of 0.72.0.
- Changing a GitHub issue hasn't been tried on GitHub yet (`README.md`, step 21). The page says that
  not every change works yet: say more, or less, once it's been tried.
- The guides name the app's buttons and settings in bold. When one gets another name, or a step
  goes another way, change it in `src/guides.tsx`.
- "Have a poke around first" has the commands of the README's step 2. Tried on 2026-12-25 on a
  fresh clone of `main`.
- Get sluis (`src/get-sluis.tsx`) has the steps for each system. Look at what goes stale: the ends of the
  files' names, that Windows' installer isn't signed, the oldest system each runs on (the Mac's is
  `minimumSystemVersion` in the shell's `tauri.conf.json`), the repositories' commands
  (the README's step 15) and the data folders (`docs/runbook.md`).
- Get sluis fits on one screen of a computer. After a change to it, look at its three tabs in a window of 1280 by 720.
- The page says what sluis does and how, not how good it is, and nothing a reader would take for granted.
