/**
 * sluis as an app's shell starts it (PLAN.md milestone 25; docs/notes/desktop.md, "What the try
 * found"): as a process of its own, with a key the shell made and the shell holding the other
 * end of standard input. When that end closes, sluis stops cleanly, so a shell that was killed
 * leaves nothing running.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { keyCookie } from "./key";

const scratch = mkdtempSync(path.join(tmpdir(), "sluis-shell-"));
writeFileSync(path.join(scratch, "index.html"), "<!doctype html><title>sluis</title>");
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A port nothing uses right now: the environment takes a number, not "any". */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

describe("sluis started by a shell", () => {
  it("stops cleanly when the shell's end of standard input closes", async () => {
    const key = "a-key-the-shell-made-0123456789-abcdef";
    const folder = path.join(scratch, "data");
    const [port, internalPort] = [await freePort(), await freePort()];
    const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        SLUIS_DATA_DIR: folder,
        SLUIS_WEB_DIR: scratch,
        SLUIS_AGENT: "off",
        SLUIS_KEY: key,
        SLUIS_STOP_WITH_STDIN: "true",
        PORT: String(port),
        INTERNAL_PORT: String(internalPort),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));

    try {
      const deadline = Date.now() + 60_000;
      for (;;) {
        const status = await fetch(`http://127.0.0.1:${port}/api/meta`, { headers: { cookie: keyCookie(key) } }).then(
          (response) => response.status,
          () => 0,
        );
        if (status === 200) break;
        if (child.exitCode !== null || Date.now() > deadline) throw new Error(`sluis didn't start:\n${output}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(existsSync(path.join(folder, "lock"))).toBe(true);

      // What the system does to the shell's end when the shell is gone, however it went.
      child.stdin.end();
      expect(await exited).toBe(0);
      expect(output).toMatch(/The app that started sluis is gone: finishing running jobs/);
      // The folder is given back, so the next start isn't refused.
      expect(existsSync(path.join(folder, "lock"))).toBe(false);
    } finally {
      child.kill("SIGKILL");
    }
  }, 90_000);
});
