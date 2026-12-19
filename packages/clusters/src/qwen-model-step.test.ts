/**
 * Qwen Code's model step (QWEN_CODE_MODEL_STEP in packages/core/src/terminals.ts), run as its
 * container runs it: by `sh` and Node, in a home of its own, against a server made here. It's
 * part of the setup of Add a pod's Qwen Code (PLAN.md M31), and core runs nothing.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { QWEN_CODE_MODEL_STEP } from "@planner/core";
import { describe, expect, it } from "vitest";

describe("Qwen Code's model step, as its container runs it", () => {
  /** Runs the step in a home of its own, against a server that answers as `answer` says, and says what it wrote and what the server was asked. */
  async function step(options: { settings?: unknown; answer: (url: string) => { status: number; body: unknown }; environment?: Record<string, string> }) {
    const home = mkdtempSync(path.join(tmpdir(), "sluis-qwen-step-"));
    const asked: { url: string; key: string | undefined }[] = [];
    const server: Server = createServer((request, response) => {
      asked.push({ url: request.url ?? "", key: request.headers.authorization });
      const { status, body } = options.answer(request.url ?? "");
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/v1`;
    try {
      if (options.settings !== undefined) {
        mkdirSync(path.join(home, ".qwen"));
        writeFileSync(path.join(home, ".qwen/settings.json"), JSON.stringify(options.settings).replaceAll("@SERVER@", base));
      }
      const result = await new Promise<{ code: number; out: string; errors: string }>((done) => {
        execFile("sh", ["-c", QWEN_CODE_MODEL_STEP], { env: { PATH: process.env.PATH ?? "", HOME: home, OPENAI_API_KEY: "made-up-key", ...options.environment } }, (error, out, errors) =>
          done({ code: error ? Number(error.code ?? 1) : 0, out, errors }),
        );
      });
      const env = path.join(home, ".qwen/.env");
      return { ...result, asked, base, env: existsSync(env) ? readFileSync(env, "utf8") : undefined };
    } finally {
      server.close();
      rmSync(home, { recursive: true, force: true });
    }
  }
  const listing = { status: 200, body: { object: "list", data: [{ id: "qwen4-35b-a3b" }, { id: "qwen3-embedding-8b" }] } };

  it("writes the first model the server lists, asked with the key, where Qwen Code reads it", async () => {
    const ran = await step({ settings: { env: { OPENAI_BASE_URL: "@SERVER@/" } }, answer: () => listing });
    expect(ran.errors).toBe("");
    expect(ran.code).toBe(0);
    expect(ran.asked).toEqual([{ url: "/v1/models", key: "Bearer made-up-key" }]);
    expect(ran.env).toBe("\nOPENAI_MODEL=qwen4-35b-a3b\n");
    expect(ran.out).toBe(`Qwen Code uses qwen4-35b-a3b, the first model ${ran.base} lists.\n`);
  });

  it("asks nothing when a model is named, in its settings' env or its environment", async () => {
    for (const named of [{ settings: { env: { OPENAI_BASE_URL: "@SERVER@", OPENAI_MODEL: "mine" } } }, { settings: { env: { OPENAI_BASE_URL: "@SERVER@" } }, environment: { OPENAI_MODEL: "mine" } }]) {
      const ran = await step({ ...named, answer: () => listing });
      expect([ran.code, ran.asked, ran.env]).toEqual([0, [], undefined]);
    }
  });

  it("stops the setup, saying what to change, when there's no server, it says no, or lists nothing", async () => {
    const nowhere = await step({ answer: () => listing });
    expect(nowhere.code).toBe(1);
    // With a model named too: Qwen Code alone would send the key to its own maker's server.
    const named = await step({ answer: () => listing, environment: { OPENAI_MODEL: "mine" } });
    expect([named.code, named.errors, named.asked]).toEqual([1, nowhere.errors, []]);
    expect(nowhere.errors).toBe("Qwen Code has no model server. Its address is OPENAI_BASE_URL in the environment of its pod, in Settings, Terminals.\n");
    const refused = await step({ settings: { env: { OPENAI_BASE_URL: "@SERVER@" } }, answer: () => ({ status: 401, body: { error: "no" } }) });
    expect(refused.code).toBe(1);
    expect(refused.errors).toContain(`${refused.base}/models answered 401: check the address, and the key in the environment of its pod.`);
    const empty = await step({ settings: { env: { OPENAI_BASE_URL: "@SERVER@" } }, answer: () => ({ status: 200, body: { data: [] } }) });
    expect(empty.errors).toContain(`${empty.base} lists no models.`);
    expect([refused.env, empty.env]).toEqual([undefined, undefined]);
    // A port nothing listens on any more.
    const closed = createServer();
    await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
    const port = (closed.address() as { port: number }).port;
    await new Promise((done) => closed.close(done));
    const unreachable = await step({ settings: { env: { OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1` } }, answer: () => listing });
    expect(unreachable.code).toBe(1);
    expect(unreachable.errors).toBe(`http://127.0.0.1:${port}/v1 did not answer (ECONNREFUSED). Its address is OPENAI_BASE_URL in the environment of its pod, in Settings, Terminals.\n`);
  });
});
