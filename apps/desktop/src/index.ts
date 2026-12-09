/**
 * `pnpm desktop`: sluis as one process on this machine (PLAN.md milestone 25, the desktop app's
 * spike). Opens the data folder, starts everything in desktop.ts, says where the app is, and
 * closes the database cleanly when it's stopped.
 *
 * The address that opens the app carries this run's key. It goes to the terminal and never
 * through the log, which may be sent on to a collector; and not at all when a shell made the
 * key (SLUIS_KEY), since the shell opens its own window with it.
 *
 * A shell also holds the other end of standard input (SLUIS_STOP_WITH_STDIN): when that closes
 * the shell is gone, and sluis stops the same clean way, so nothing is left running behind a
 * shell that was killed (docs/notes/desktop.md, "What the try found").
 *
 * Settings' Reset starts sluis again inside this process, on the same address with the same key
 * (desktop.ts). Only when that fails does the process end, with an error.
 */
import { safeErrorText } from "@planner/db";
import { log, startTelemetry } from "@planner/telemetry";
import { startDesktop } from "./desktop";
import { loadDesktopEnv } from "./env";

async function main(): Promise<void> {
  const telemetry = startTelemetry("sluis-desktop", process.env);
  const started = performance.now();
  const env = loadDesktopEnv(process.env);
  // A reset that stopped sluis and couldn't start it again leaves nothing to answer the window: end, so a shell says so.
  const failed = () => void telemetry.shutdown().finally(() => process.exit(1));
  const desktop = await startDesktop({ ...env, env: process.env, telemetry, onFailure: failed });
  log.info(`sluis is at ${desktop.url} (started in ${Math.round(performance.now() - started)} ms). Its data is in ${env.folder}.`);
  if (!env.key) process.stderr.write(`\nOpen sluis with this address. It works until sluis stops, and only this run's key opens it:\n\n  ${desktop.openUrl}\n\n`);

  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`${why}: finishing running jobs, then closing the database.`);
    await desktop.stop();
    await telemetry.shutdown();
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
  // The shell never writes to it, so the only thing that arrives is its end: the shell quit, or
  // was killed and could stop nothing itself.
  if (env.stopWithStdin) {
    const gone = () => void stop("The app that started sluis is gone");
    process.stdin.on("end", gone).on("error", gone).resume();
  }
}

main().catch((error: unknown) => {
  log.error(safeErrorText(error));
  process.exit(1);
});
