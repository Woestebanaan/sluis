/** The pretend cluster (pretend.ts): that it's a cluster as far as the browser tests go. */
import { describe, expect, it } from "vitest";
import { pretendClusters } from "./pretend";
import { tarEnd, tarHeader, tarPadding } from "./tar";
import type { TerminalSpec } from "./terminal";

const SPEC: TerminalSpec = { name: "sluis-one", image: "docker.io/library/node:22", setup: "", command: "sh", keepSeconds: 60, secrets: { HARNESS_TOKEN: "the-value" }, network: { kind: "none" }, memoryGb: 4 };
const READY = { name: "sluis-pretend", server: "https://pretend.example.com:6443" };

describe("the pretend cluster", () => {
  it("has a context that's made ready, one that isn't, and one sluis can't use", async () => {
    const clusters = pretendClusters();
    const look = await clusters.read(["~/.kube/config"]);
    expect(look.contexts.map((context) => [context.name, context.cant !== undefined])).toEqual([["sluis-pretend", false], ["pretend", false], ["work", true]]);
    expect(await clusters.on([], READY).look()).toEqual({ state: "ready" });
    expect(await clusters.on([], READY).limits()).toEqual({ memoryGb: 24, processors: 16 });
    expect(await clusters.on([], { name: "pretend", server: READY.server }).look()).toEqual({ state: "notReady" });
  });

  it("starts a terminal that comes up, echoes what's typed, and ends with the code it's told", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    expect((await cluster.lookAt(SPEC.name)).stage).toBe("fetching");
    const up = await cluster.lookAt(SPEC.name);
    expect(up).toEqual({ stage: "up", pod: "sluis-one-pod" });
    const stream = cluster.attach("sluis-one-pod");
    let screen = "";
    stream.onOutput((_channel, data) => (screen += data.toString()));
    await stream.opened;
    await cluster.go("sluis-one-pod");
    expect(await cluster.progress("sluis-one-pod")).toEqual({ running: true, tooLong: false });
    stream.resize(120, 40);
    await stream.write("echo hello\rsize\renv\r");
    expect(screen).toBe("/workspace # echo hello\r\nhello\r\n/workspace # size\r\n40 120\r\n/workspace # env\r\nHARNESS_TOKEN=(a secret)\r\n/workspace # ");
    expect(screen).not.toContain("the-value");
    const seen: unknown[] = [];
    const watch = cluster.watch("sluis-one-pod", (progress) => seen.push(progress));
    await stream.write("exit 7\r");
    await watch.ended;
    expect(seen.at(-1)).toEqual({ running: true, tooLong: false, exit: 7 });
    expect(await cluster.writtenBefore("sluis-one-pod", 80)).toContain("[sluis] Ended with code 7.");
  });

  it("asks its terminal where the cursor is, and says what it's told", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    await cluster.lookAt(SPEC.name);
    const stream = cluster.attach("sluis-one-pod");
    let screen = "";
    stream.onOutput((_channel, data) => (screen += data.toString()));
    await cluster.go("sluis-one-pod");
    await stream.write("where\r");
    expect(screen.endsWith("where\r\n\u001b[6n")).toBe(true);
    await stream.write("\u001b[3;14R");
    expect(screen.endsWith("at 3 14\r\n/workspace # ")).toBe(true);
  });

  it("takes an archive into its /workspace, and its program lists, reads, writes and removes what's there", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    await cluster.lookAt(SPEC.name);
    const stream = cluster.attach("sluis-one-pod");
    let screen = "";
    stream.onOutput((_channel, data) => (screen += data.toString()));
    const text = Buffer.from("# Shop\n");
    async function* archive() {
      yield tarHeader({ path: "shop", type: "folder", size: 0, runs: true, mtime: 0 });
      yield Buffer.concat([tarHeader({ path: "shop/readme.md", type: "file", size: text.length, runs: false, mtime: 1_800_000_000 }), text, tarPadding(text.length)]);
      yield tarHeader({ path: "shop/latest", type: "link", size: 0, runs: false, mtime: 0, linkTo: "readme.md" });
      yield tarEnd();
    }
    await cluster.copyIn("sluis-one-pod", archive());
    await cluster.go("sluis-one-pod");
    await stream.write("ls\rcat shop/readme.md\rwrite shop/new.txt made here\rrm shop/latest\rls\r");
    expect(screen).toContain("ls\r\nshop\r\nshop/latest\r\nshop/readme.md\r\n");
    expect(screen).toContain("# Shop\r\n");
    expect(screen.endsWith("ls\r\nshop\r\nshop/new.txt\r\nshop/readme.md\r\n/workspace # ")).toBe(true);
  });

  it("rings its bell, stops, and is gone once removed", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    await cluster.lookAt(SPEC.name);
    const stream = cluster.attach("sluis-one-pod");
    let screen = "";
    stream.onOutput((_channel, data) => (screen += data.toString()));
    await cluster.go("sluis-one-pod");
    await stream.write("ask\r");
    expect(screen).toContain("\u0007");
    await cluster.stop("sluis-one-pod");
    expect((await cluster.progress("sluis-one-pod")).exit).toBe(143);
    expect(await cluster.there()).toEqual(["sluis-one"]);
    let over = false;
    void stream.closed.then(() => (over = true));
    await cluster.remove(SPEC.name);
    expect(await cluster.lookAt(SPEC.name)).toEqual({ stage: "gone" });
    // Its stream ends with it, as a cluster's does.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(over).toBe(true);
  });

  it("has the task's file once it was written", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    await cluster.lookAt(SPEC.name);
    const stream = cluster.attach("sluis-one-pod");
    let screen = "";
    stream.onOutput((_channel, data) => (screen += data.toString()));
    await cluster.go("sluis-one-pod");
    await stream.write("cat /sluis/task.md\r");
    expect(screen).toContain("No such file or directory");
    await cluster.writeTask("sluis-one-pod", "# The task: SHOP-14\nline two");
    await stream.write("cat /sluis/task.md\r");
    expect(screen).toContain("# The task: SHOP-14\r\nline two\r\n/workspace # ");
    // A kind's config file, by its path.
    await cluster.writeConfigFile("sluis-one-pod", "~/.qwen/settings.json", '{\n  "telemetry": { "enabled": false }\n}');
    await stream.write("cat ~/.qwen/settings.json\r");
    expect(screen).toContain('{\r\n  "telemetry": { "enabled": false }\r\n}\r\n/workspace # ');
  });

  it("refuses a second terminal under a name, and one whose image isn't there stays stuck", async () => {
    const cluster = pretendClusters().on([], READY);
    await cluster.start(SPEC);
    await expect(cluster.start(SPEC)).rejects.toMatchObject({ problem: "conflict" });
    await cluster.start({ ...SPEC, name: "sluis-two", image: "docker.io/library/no-such-image:1" });
    expect((await cluster.lookAt("sluis-two")).stage).toBe("stuck");
  });
});
