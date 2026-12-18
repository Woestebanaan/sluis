/**
 * A terminal on a cluster (terminal.ts): what's sent for a start and in which order, what every
 * pod is made with, and what a look at Minikube's recorded answers says (replay.ts).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path_ from "node:path";
import { describe, expect, it } from "vitest";
import { ClusterError } from "./client";
import { replay, type ScriptedStream } from "./replay";
import { jobOf, kindTestJobOf, kindTestPolicyOf, LINES, NETWORK_TEST_IMAGE, networkPolicyOf, networkTestJobOf, secretOf, startAllowance, terminalsOn, type TerminalSpec } from "./terminal";

const SPEC: TerminalSpec = {
  name: "sluis-fixture",
  image: "docker.io/library/node:22",
  setup: "npm install -g some-harness",
  command: "some-harness",
  keepSeconds: 86_400,
  secrets: { HARNESS_TOKEN: "the-value" },
  network: { kind: "internet" },
};
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a manifest, read loosely here

describe("what every pod is made with", () => {
  const job = jobOf(SPEC, true) as Json;
  const pod = job.spec.template.spec as Json;
  const container = pod.containers[0] as Json;

  it("is one container on a TTY, with sluis's lines as its first program", () => {
    expect(pod.containers).toHaveLength(1);
    expect(container).toMatchObject({ name: "terminal", image: SPEC.image, command: ["sh", "-c", LINES], tty: true, stdin: true });
  });

  it("gets no token of the cluster, a user namespace of its own, and no volume", () => {
    expect(pod).toMatchObject({ automountServiceAccountToken: false, hostUsers: false, enableServiceLinks: false, restartPolicy: "Never" });
    expect(pod.volumes).toBeUndefined();
    expect(container.volumeMounts).toBeUndefined();
    expect(container.securityContext).toBeUndefined();
    for (const word of ["hostNetwork", "hostPID", "hostIPC", "hostPath", "serviceAccountName"]) expect(JSON.stringify(job)).not.toContain(word);
  });

  it("is held back until its Secret and its NetworkPolicy are there, runs once, and is tidied up by the cluster", () => {
    expect(job.spec).toMatchObject({ suspend: true, backoffLimit: 0, ttlSecondsAfterFinished: 60 });
  });

  it("is ended by the cluster if it never comes up: as long as an ended one stays, and an hour at least", () => {
    expect(job.spec.activeDeadlineSeconds).toBe(86_400);
    expect(container.env).toContainEqual({ name: "SLUIS_START", value: "86400" });
    expect(startAllowance({ keepSeconds: 600 })).toBe(3600);
    expect((jobOf({ ...SPEC, keepSeconds: 600 }, false) as Json).spec.activeDeadlineSeconds).toBe(3600);
  });

  it("has the setup, the command and how long it stays as text for the lines, and its secrets only by the Secret's name", () => {
    expect(container.env).toEqual([
      { name: "SLUIS_SETUP", value: SPEC.setup },
      { name: "SLUIS_COMMAND", value: SPEC.command },
      { name: "SLUIS_KEEP", value: "86400" },
      { name: "SLUIS_START", value: "86400" },
      { name: "TERM", value: "xterm-256color" },
    ]);
    expect(container.envFrom).toEqual([{ secretRef: { name: SPEC.name } }]);
    expect(JSON.stringify(job)).not.toContain("the-value");
    expect((jobOf({ ...SPEC, secrets: {} }, false) as Json).spec.template.spec.containers[0].envFrom).toBeUndefined();
  });

  it("takes the longest run, the memory and the processors when its kind sets them", () => {
    const sized = (jobOf({ ...SPEC, longestRunSeconds: 3600, memoryGb: 8, processors: 2 }, true) as Json).spec.template.spec.containers[0] as Json;
    expect(sized.env).toContainEqual({ name: "SLUIS_LONGEST", value: "3600" });
    expect(sized.resources).toEqual({ limits: { memory: "8Gi", cpu: "2" } });
    expect(container.resources).toBeUndefined();
  });

  it("refuses a name the cluster wouldn't take", () => {
    expect(() => jobOf({ ...SPEC, name: "Not A Name" }, false)).toThrow(ClusterError);
  });
});

describe("a terminal's secret and its network", () => {
  it("belong to its Job, so the cluster takes them with it", () => {
    const owner = [{ apiVersion: "batch/v1", kind: "Job", name: SPEC.name, uid: "the-uid", controller: false, blockOwnerDeletion: false }];
    expect(secretOf(SPEC, "the-uid")).toMatchObject({ kind: "Secret", metadata: { name: SPEC.name, ownerReferences: owner }, stringData: { HARNESS_TOKEN: "the-value" } });
    expect(networkPolicyOf(SPEC, "the-uid")).toMatchObject({ kind: "NetworkPolicy", metadata: { name: SPEC.name, ownerReferences: owner } });
  });

  const egress = (network: TerminalSpec["network"]) => ((networkPolicyOf({ ...SPEC, network }, "u") as Json).spec as Json).egress as Json[];
  const names = { to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } } }], ports: [{ protocol: "UDP", port: 53 }, { protocol: "TCP", port: 53 }] };

  it("lets nothing in, whatever the network", () => {
    for (const network of [{ kind: "none" }, { kind: "internet" }] as const) {
      const spec = (networkPolicyOf({ ...SPEC, network }, "u") as Json).spec as Json;
      expect(spec.policyTypes).toEqual(["Ingress", "Egress"]);
      expect(spec.ingress).toBeUndefined();
      expect(spec.podSelector).toEqual({ matchLabels: { "sluis/terminal": SPEC.name } });
    }
  });

  it("lets nothing out for none, not even a name's lookup", () => {
    expect(egress({ kind: "none" })).toEqual([]);
  });

  it("lets the internet out as every address but the private ranges, with the cluster's name server", () => {
    expect(egress({ kind: "internet" })).toEqual([names, { to: [{ ipBlock: { cidr: "0.0.0.0/0", except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"] } }] }]);
  });

  it("lets out only the addresses listed, each on its port when it names one", () => {
    expect(egress({ kind: "addresses", to: [{ cidr: "192.168.1.20/32", port: 9931 }, { cidr: "203.0.113.0/24" }] })).toEqual([
      names,
      { to: [{ ipBlock: { cidr: "192.168.1.20/32" } }], ports: [{ protocol: "TCP", port: 9931 }] },
      { to: [{ ipBlock: { cidr: "203.0.113.0/24" } }] },
    ]);
  });
});

describe("sluis's lines", () => {
  it("wait for the copies, run the setup and then the command, note the code and wait", () => {
    const order = ["until [ -e /sluis/go ]", 'sh -c "$SLUIS_SETUP"', ": > /sluis/running", 'sh -c "$SLUIS_COMMAND"', 'echo "$code" > /sluis/exit', '-lt "$SLUIS_KEEP"'];
    const places = order.map((part) => LINES.indexOf(part));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it("never wait by spinning: a sleep that takes no part of a second falls back to a whole one", () => {
    expect(LINES).toContain("sleep 0.2 2>/dev/null || sleep 1");
  });

  it("end, and say so, when they're never told to go on in the time to come up", () => {
    const waiting = LINES.slice(0, LINES.indexOf("cd /workspace"));
    expect(waiting).toContain('-ge "$SLUIS_START" ]; then printf \'\\n[sluis] Ended: sluis never told it to go on.\\n\'; exit 1; fi');
  });
});

const JOBS = "/apis/batch/v1/namespaces/sluis/jobs";

describe("a start", () => {
  it("makes the Job held back, then its Secret and its NetworkPolicy, and then lets it go", async () => {
    const { cluster, calls } = replay([[/^POST .*\/jobs$/, "jobMade"], [/^POST /, { status: 201, body: {} }], [/^PATCH /, "jobHeld"]]);
    await terminalsOn(cluster).start(SPEC);
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`POST ${JOBS}`, "POST /api/v1/namespaces/sluis/secrets", "POST /apis/networking.k8s.io/v1/namespaces/sluis/networkpolicies", `PATCH ${JOBS}/sluis-fixture`]);
    expect((calls[0]?.body as Json).spec.suspend).toBe(true);
    const uid = "18b15313-a10d-4fc8-bb8a-023a4e39825c";
    expect((calls[1]?.body as Json).metadata.ownerReferences[0].uid).toBe(uid);
    expect((calls[2]?.body as Json).metadata.ownerReferences[0].uid).toBe(uid);
    expect(calls[3]).toMatchObject({ body: { spec: { suspend: false } }, contentType: "application/merge-patch+json" });
  });

  it("makes no Secret for a terminal without secrets", async () => {
    const { cluster, calls } = replay([[/^POST .*\/jobs$/, "jobMade"], [/^POST /, { status: 201, body: {} }], [/^PATCH /, "jobHeld"]]);
    await terminalsOn(cluster).start({ ...SPEC, secrets: {} });
    expect(calls.map((call) => call.path)).not.toContain("/api/v1/namespaces/sluis/secrets");
  });

  it("removes the Job again when a later step fails, and says what the cluster said", async () => {
    const { cluster, calls } = replay([[/^POST .*\/jobs$/, "jobMade"], [/^POST .*\/secrets$/, "accountMayNot"], [/^DELETE /, "jobRemoved"]]);
    await expect(terminalsOn(cluster).start(SPEC)).rejects.toThrow("The cluster doesn't allow this context that");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: `${JOBS}/sluis-fixture?propagationPolicy=Background` });
  });

  it("says a name is taken, and removes nothing of the terminal that has it", async () => {
    const { cluster, calls } = replay([[/^POST .*\/jobs$/, "jobAgain"]]);
    await expect(terminalsOn(cluster).start(SPEC)).rejects.toMatchObject({ problem: "conflict" });
    expect(calls).toHaveLength(1);
  });
});

describe("a look at a terminal", () => {
  const lookWith = async (podAnswer: Parameters<typeof replay>[0][number][1], more: Parameters<typeof replay>[0] = []) => terminalsOn(replay([[/^GET .*\/pods\?/, podAnswer], ...more]).cluster).lookAt("sluis-fixture");

  it("says the image is being fetched, then that it's up, then that it's over", async () => {
    expect(await lookWith("podPlaced")).toMatchObject({ stage: "waiting" });
    expect(await lookWith("podFetching")).toMatchObject({ stage: "fetching" });
    expect(await lookWith("podUp")).toMatchObject({ stage: "up", pod: expect.stringMatching(/^sluis-/) });
    expect(await lookWith("podOver")).toMatchObject({ stage: "over" });
  });

  it("says in the cluster's words why an image doesn't come", async () => {
    const look = await lookWith("podNoImage");
    expect(look.stage).toBe("stuck");
    expect(look.said).toContain("pull access denied, repository does not exist or may require authorization");
  });

  it("says why a pod has no place, in the cluster's words (made up: Minikube had room)", async () => {
    const pod = { metadata: { name: "sluis-fixture-abcde" }, status: { phase: "Pending", conditions: [{ type: "PodScheduled", status: "False", reason: "Unschedulable", message: "0/1 nodes are available: 1 Insufficient memory." }] } };
    expect(await lookWith({ status: 200, body: { items: [pod] } })).toEqual({ stage: "waiting", pod: "sluis-fixture-abcde", said: "0/1 nodes are available: 1 Insufficient memory." });
  });

  it("finds a quota's refusal in the Job's events, where alone it is", async () => {
    const look = await lookWith("noPods", [[/^GET .*\/jobs\//, "jobHeld"], [/^GET .*\/events\?/, "eventsQuota"]]);
    expect(look.stage).toBe("stuck");
    expect(look.said).toMatch(/^Error creating: pods "sluis-b[\w-]+" is forbidden: exceeded quota: sluis-terminals/);
  });

  it("waits for a Job that has no pod yet and no warning, also where events may not be read", async () => {
    expect(await lookWith("noPods", [[/^GET .*\/jobs\//, "jobHeld"], [/^GET .*\/events\?/, "accountMayNot"]])).toEqual({ stage: "waiting" });
  });

  it("says a terminal is gone when the cluster has neither its pod nor its Job", async () => {
    expect(await lookWith("noPods", [[/^GET .*\/jobs\//, "jobMissing"]])).toEqual({ stage: "gone" });
  });
});

describe("a look at a cluster", () => {
  it("tells a namespace made ready from one that isn't, by the file's NetworkPolicy", async () => {
    expect(await terminalsOn(replay([[/networkpolicies\/sluis-nothing-by-itself$/, "ready"]]).cluster).look()).toEqual({ state: "ready" });
    expect(await terminalsOn(replay([[/./, "notReady"]]).cluster).look()).toEqual({ state: "notReady" });
  });

  it("says a sign-in was refused, and why", async () => {
    expect(await terminalsOn(replay([[/./, "badToken"]]).cluster).look()).toEqual({ state: "refused", said: "The cluster doesn't take this context's sign-in. If its token ran out, renew it in kubectl's file." });
    expect((await terminalsOn(replay([[/./, "accountElsewhere"]]).cluster).look()).state).toBe("refused");
  });
});

describe("in a terminal's container", () => {
  const withStreams = (onStream: (stream: ScriptedStream) => void, rules: Parameters<typeof replay>[0] = []) => {
    const replayed = replay(rules, { onStream });
    return { ...replayed, terminals: terminalsOn(replayed.cluster) };
  };
  const later = (work: () => void) => void setTimeout(work, 0);
  const commandOf = (stream: ScriptedStream) => new URL(`https://cluster${stream.path}`).searchParams.getAll("command");

  it("lifts the time to come up from its Job, with a null that takes the field away", async () => {
    const { terminals, calls } = withStreams(() => undefined, [[/^PATCH /, "jobHeld"]]);
    await terminals.cameUp("sluis-fixture");
    expect(calls).toEqual([{ method: "PATCH", path: `${JOBS}/sluis-fixture`, body: { spec: { activeDeadlineSeconds: null } }, contentType: "application/merge-patch+json" }]);
  });

  it("reads what a terminal wrote before from the log's last lines, and keeps their last bytes from a line's start", async () => {
    const log = `${"an old line\n".repeat(50)}the line before\nthe newest line\n`;
    const { terminals, calls } = withStreams(() => undefined, [[/^GET .*\/log\?/, { status: 200, body: log }]]);
    expect(await terminals.writtenBefore("the-pod", 30)).toBe("the newest line\n");
    expect(calls[0]?.path).toBe("/api/v1/namespaces/sluis/pods/the-pod/log?container=terminal&tailLines=10000");
    // Without a line's end in them, from a character's start.
    const wide = withStreams(() => undefined, [[/^GET .*\/log\?/, { status: 200, body: `aaaa${"é".repeat(10)}` }]]);
    expect(await wide.terminals.writtenBefore("the-pod", 7)).toBe("ééé");
    // All of it when it's shorter.
    expect(await withStreams(() => undefined, [[/^GET .*\/log\?/, { status: 200, body: "short\n" }]]).terminals.writtenBefore("the-pod", 30)).toBe("short\n");
  });

  it("tells the lines to go on, and says so when that failed", async () => {
    const went = withStreams((stream) => later(() => stream.ends({ code: 0 })));
    await went.terminals.go("the-pod");
    expect(went.streams[0]?.path).toMatch(/^\/api\/v1\/namespaces\/sluis\/pods\/the-pod\/exec\?container=terminal&/);
    expect(commandOf(went.streams[0] as ScriptedStream)).toEqual(["sh", "-c", ": > /sluis/go"]);
    const failed = withStreams((stream) => later(() => (stream.says(2, "sh: can't create /sluis/go: Read-only file system\n"), stream.ends({ code: 1 }))));
    await expect(failed.terminals.go("the-pod")).rejects.toThrow("The container couldn't be told to go on: sh: can't create /sluis/go: Read-only file system");
  });

  it("writes the task's file where a program finds it, as what the file's writer reads and never as a command", async () => {
    const wrote = withStreams((stream) => later(() => stream.ends({ code: 0 })));
    await wrote.terminals.writeTask("the-pod", "# The task: SHOP-14\n\n$(rm -rf /) `id`\n");
    const stream = wrote.streams[0] as ScriptedStream;
    expect(commandOf(stream)).toEqual(["sh", "-c", 'cat > "$0"', "/sluis/task.md"]);
    expect(new URL(`https://cluster${stream.path}`).searchParams.get("stdin")).toBe("true");
    expect(Buffer.concat(stream.sent).toString()).toBe("# The task: SHOP-14\n\n$(rm -rf /) `id`\n");
    expect(stream.inputEnded).toBe(true);
    const failed = withStreams((one) => later(() => (one.says(2, "sh: can't create /sluis/task.md: No space left on device\n"), one.ends({ code: 1 }))));
    await expect(failed.terminals.writeTask("the-pod", "x")).rejects.toThrow("The task's file couldn't be written into the container: sh: can't create /sluis/task.md: No space left on device");
  });

  it("writes a kind's config file at its path in the home folder, with the folders it's in, and never reads the path as a command", async () => {
    const wrote = withStreams((stream) => later(() => stream.ends({ code: 0 })));
    await wrote.terminals.writeConfigFile("the-pod", "~/.claude/settings.json", '{ "theme": "dark" }\n');
    const stream = wrote.streams[0] as ScriptedStream;
    const [sh, dashC, script, path] = commandOf(stream);
    expect([sh, dashC, path]).toEqual(["sh", "-c", "~/.claude/settings.json"]);
    expect(Buffer.concat(stream.sent).toString()).toBe('{ "theme": "dark" }\n');
    expect(stream.inputEnded).toBe(true);
    // The script itself, run by this machine's sh in a folder of the test's own as home.
    const home = mkdtempSync(path_.join(tmpdir(), "sluis-config-"));
    try {
      for (const [at, text] of [["~/.claude/settings.json", "one"], ["~/$(touch pwned).json", "two"], [`${home}/abs/x.toml`, "three"]] as const) {
        const ran = spawnSync("sh", ["-c", script ?? "", at], { input: text, env: { PATH: process.env.PATH ?? "", HOME: home } });
        expect(ran.status, ran.stderr.toString()).toBe(0);
      }
      expect(readFileSync(path_.join(home, ".claude/settings.json"), "utf8")).toBe("one");
      expect(readFileSync(path_.join(home, "$(touch pwned).json"), "utf8")).toBe("two");
      expect(readFileSync(path_.join(home, "abs/x.toml"), "utf8")).toBe("three");
      expect(existsSync("pwned")).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
    const failed = withStreams((one) => later(() => (one.says(2, "sh: can't create /root/.claude/settings.json: Read-only file system\n"), one.ends({ code: 1 }))));
    await expect(failed.terminals.writeConfigFile("the-pod", "~/.claude/settings.json", "x")).rejects.toThrow("sluis couldn't write ~/.claude/settings.json into the container: sh: can't create /root/.claude/settings.json: Read-only file system");
  });

  it("unpacks the copies with the container's own tar, as the archive comes, and says why when it can't", async () => {
    const went = withStreams((stream) => later(() => stream.ends({ code: 0 })));
    async function* archive() {
      yield Buffer.from("first");
      yield Buffer.from("second");
    }
    await went.terminals.copyIn("the-pod", archive());
    const stream = went.streams[0] as ScriptedStream;
    expect(commandOf(stream)).toEqual(["tar", "-x", "-f", "-", "-C", "/workspace"]);
    expect(Buffer.concat(stream.sent).toString()).toBe("firstsecond");
    expect(stream.inputEnded).toBe(true);
    const failed = withStreams((one) => later(() => (one.says(2, "sh: tar: not found\n"), one.ends({ code: 127 }))));
    await expect(failed.terminals.copyIn("the-pod", archive())).rejects.toThrow("The copies couldn't be unpacked in the container: sh: tar: not found Its image needs tar.");
  });

  it("reads how far the lines are", async () => {
    const at = async (said: string) => withStreams((stream) => later(() => (stream.says(1, said), stream.ends()))).terminals.progress("the-pod");
    expect(await at("\n")).toEqual({ running: false, tooLong: false });
    expect(await at("\nrunning\n")).toEqual({ running: true, tooLong: false });
    expect(await at("129\nrunning\n")).toEqual({ running: true, tooLong: false, exit: 129 });
    expect(await at("143\nrunning\ntoo-long\n")).toEqual({ running: true, tooLong: true, exit: 143 });
    expect(await at("1\n")).toEqual({ running: false, tooLong: false, exit: 1 });
  });

  it("takes no exit code that isn't one: the file is the container's to write", async () => {
    const said = "0; rm -rf /\nrunning\n";
    expect(await withStreams((stream) => later(() => (stream.says(1, said), stream.ends()))).terminals.progress("the-pod")).toEqual({ running: true, tooLong: false });
  });

  it("watches: says when the command starts and when it ends, and is over then", async () => {
    const seen: unknown[] = [];
    const { terminals, streams } = withStreams(() => undefined);
    const watch = terminals.watch("the-pod", (progress) => seen.push(progress));
    await new Promise((done) => setTimeout(done, 5));
    const stream = streams[0] as ScriptedStream;
    stream.says(1, "runn");
    stream.says(1, "ing\n");
    expect(seen).toEqual([{ running: true, tooLong: false }]);
    stream.says(1, "too-long\nexit 143\n");
    expect(seen.at(-1)).toEqual({ running: true, tooLong: true, exit: 143 });
    stream.ends();
    await watch.ended;
  });

  it("ends a watch that's stopped, and one whose stream the cluster refused", async () => {
    const { terminals, streams } = withStreams(() => undefined);
    const watch = terminals.watch("the-pod", () => undefined);
    await new Promise((done) => setTimeout(done, 5));
    watch.stop();
    await watch.ended;
    expect(streams).toHaveLength(1);
    const refused = terminalsOn(replay([], { refuseStream: new ClusterError("missing", "gone") }).cluster).watch("the-pod", () => undefined);
    await refused.ended;
  });

  it("stops by ending every program but the lines: asked first, then for good", async () => {
    const { terminals, streams } = withStreams((stream) => later(() => stream.ends()));
    await terminals.stop("the-pod");
    expect(commandOf(streams[0] as ScriptedStream)).toEqual(["sh", "-c", "trap '' TERM HUP; kill -TERM -1; kill -HUP -1; sleep 3; kill -KILL -1"]);
  });

  it("attaches to the TTY, and passes typing, a size and what's written", async () => {
    const { terminals, streams } = withStreams(() => undefined);
    const stream = terminals.attach("the-pod");
    const written: string[] = [];
    stream.onOutput((_channel, data) => written.push(data.toString()));
    await stream.opened;
    expect(streams[0]?.path).toBe("/api/v1/namespaces/sluis/pods/the-pod/attach?container=terminal&stdin=true&stdout=true&tty=true");
    await stream.write("ls\r");
    (streams[0] as ScriptedStream).says(1, "a  b\r\n");
    expect(written).toEqual(["a  b\r\n"]);
    expect(Buffer.concat((streams[0] as ScriptedStream).sent).toString()).toBe("ls\r");
    stream.close();
    await stream.closed;
  });

  it("says whether the cluster holds a terminal to its network", async () => {
    const tried = async (word: string) => withStreams((stream) => later(() => (stream.says(1, `${word}\n`), stream.ends()))).terminals.holdsNetwork("the-pod");
    expect(await tried("open")).toBe(false);
    expect(await tried("closed")).toBe(true);
    expect(await tried("unknown")).toBeUndefined();
  });

  it("looks a terminal's names up in its container, as getent or nslookup says them, and only IPv4 addresses", async () => {
    const asked: string[][] = [];
    const lookedUp = (said: string) =>
      withStreams((stream) => (asked.push(commandOf(stream)), later(() => (stream.says(1, said), stream.ends())))).terminals.lookUp("the-pod", ["model.example.com", "gone.example.com"]);
    const found = await lookedUp("model.example.com 192.0.2.10\nmodel.example.com 192.0.2.10\nmodel.example.com 192.0.2.11\nmodel.example.com 2001:db8::1\nmodel.example.com 1:\nmodel.example.com host\nelse.example.com 192.0.2.99\n");
    expect(found).toEqual(new Map([["model.example.com", ["192.0.2.10", "192.0.2.11"]], ["gone.example.com", []]]));
    // The names go in as arguments of the script, never into its text.
    expect(asked[0]?.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(asked[0]?.slice(3)).toEqual(["sluis-look-up", "model.example.com", "gone.example.com"]);
    expect(asked[0]?.[2]).not.toContain("model.example.com");
    await expect(lookedUp("no-lookup\n")).rejects.toThrow("The image can't look a name up: it has neither getent nor nslookup. List model.example.com and gone.example.com by their addresses instead, or start it from another image.");
  });

  it("looks names up with the container's getent, else its nslookup, and says when it has neither", async () => {
    let script = "";
    await withStreams((stream) => ((script = commandOf(stream)[2] ?? ""), later(() => (stream.says(1, ""), stream.ends())))).terminals.lookUp("the-pod", ["a.example.com"]);
    const bin = mkdtempSync(path_.join(tmpdir(), "sluis-look-up-"));
    const awk = spawnSync("sh", ["-c", "command -v awk"]).stdout.toString().trim();
    const program = (name: string, text: string) => writeFileSync(path_.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    const run = (...names: string[]) => {
      const ran = spawnSync("/bin/sh", ["-c", script, "sluis-look-up", ...names], { env: { PATH: bin } });
      expect(ran.status, ran.stderr.toString()).toBe(0);
      return ran.stdout.toString();
    };
    try {
      expect(run("a.example.com")).toBe("no-lookup\n");
      symlinkSync(awk, path_.join(bin, "awk"));
      // busybox's nslookup: its name server's address first, then each of the name's.
      program("nslookup", '[ "$1" = a.example.com ] || exit 1\nprintf "Server:\\t\\t10.96.0.10\\nAddress:\\t10.96.0.10:53\\n\\nNon-authoritative answer:\\nName:\\ta.example.com\\nAddress: 192.0.2.10\\nName:\\ta.example.com\\nAddress: 192.0.2.11\\n"');
      expect(run("a.example.com", "b.example.com")).toBe("a.example.com 192.0.2.10\na.example.com 192.0.2.11\n");
      // glibc's getent: each address three times, once for each kind of socket.
      program("getent", '[ "$1" = ahostsv4 ] && [ "$2" = a.example.com ] || exit 2\nprintf "192.0.2.20      STREAM a.example.com\\n192.0.2.20      DGRAM\\n192.0.2.20      RAW\\n"');
      expect(run("a.example.com", "b.example.com")).toBe("a.example.com 192.0.2.20\na.example.com 192.0.2.20\na.example.com 192.0.2.20\n");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it("lets a terminal reach what its names found with a second NetworkPolicy of its Job's", async () => {
    const { cluster, calls } = replay([[/^GET .*\/jobs\//, "jobMade"], [/^POST /, { status: 201, body: {} }]]);
    await terminalsOn(cluster).allow("sluis-fixture", [{ cidr: "192.0.2.10/32", port: 443 }, { cidr: "192.0.2.11/32" }]);
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET ${JOBS}/sluis-fixture`, "POST /apis/networking.k8s.io/v1/namespaces/sluis/networkpolicies"]);
    expect(calls[1]?.body).toMatchObject({
      metadata: { name: "sluis-fixture-names", ownerReferences: [{ kind: "Job", name: "sluis-fixture" }] },
      spec: { podSelector: { matchLabels: { "sluis/terminal": "sluis-fixture" } }, policyTypes: ["Egress"], egress: [{ to: [{ ipBlock: { cidr: "192.0.2.10/32" } }], ports: [{ protocol: "TCP", port: 443 }] }, { to: [{ ipBlock: { cidr: "192.0.2.11/32" } }] }] },
    });
    // Nothing found, nothing asked.
    const none = replay([]);
    await terminalsOn(none.cluster).allow("sluis-fixture", []);
    expect(none.calls).toEqual([]);
  });

  it("removes a terminal by its Job, and takes one that's gone as removed", async () => {
    const there = replay([[/^DELETE /, "jobRemoved"]]);
    await terminalsOn(there.cluster).remove("sluis-fixture");
    expect(there.calls).toEqual([{ method: "DELETE", path: `${JOBS}/sluis-fixture?propagationPolicy=Background` }]);
    await terminalsOn(replay([[/^DELETE /, "removeMissing"]]).cluster).remove("sluis-never-was");
    await expect(terminalsOn(replay([[/^DELETE /, "accountMayNot"]]).cluster).remove("x")).rejects.toThrow(ClusterError);
  });
});

describe("the test of whether a cluster holds a terminal to its network", () => {
  const ended = { status: 200, body: { items: [{ metadata: { name: "sluis-network-test-x-abcde" }, status: { phase: "Succeeded", containerStatuses: [{ name: "network-test", state: { terminated: { exitCode: 0 } } }] } }] } };
  const tested = (said: string, pods: Parameters<typeof replay>[0][number][1] = ended, more: Parameters<typeof replay>[0] = []) => {
    const { cluster, calls } = replay([[/^POST .*\/jobs$/, "jobMade"], [/^GET .*\/pods\?/, pods], [/^GET .*\/log\?/, { status: 200, body: said }], [/^DELETE .*\/jobs\//, "jobRemoved"], ...more]);
    return { result: terminalsOn(cluster).testNetwork({ everyMs: 1, withinMs: 50 }), calls };
  };

  it("is a small container with nothing of a terminal's: no policy of its own, no token, no secret, a user namespace of its own", () => {
    const job = networkTestJobOf("sluis-network-test-x") as Json;
    const pod = job.spec.template.spec as Json;
    expect(pod).toMatchObject({ automountServiceAccountToken: false, hostUsers: false, enableServiceLinks: false, restartPolicy: "Never" });
    expect(pod.containers).toHaveLength(1);
    expect(pod.containers[0]).toMatchObject({ image: NETWORK_TEST_IMAGE, command: ["sh", "-c", expect.stringContaining("KUBERNETES_SERVICE_HOST")] });
    expect(job.spec).toMatchObject({ backoffLimit: 0, activeDeadlineSeconds: 120 });
    // No terminal's label, so no terminal's NetworkPolicy takes it: the namespace's own, which lets nothing through, is all it has.
    expect(JSON.stringify(job)).not.toContain("sluis/terminal");
    for (const word of ["envFrom", "volumes", "hostNetwork", "serviceAccountName"]) expect(JSON.stringify(job)).not.toContain(word);
  });

  it("says the network is held when the API couldn't be reached, and not when it could; its Job is removed after", async () => {
    const closed = tested("closed\n");
    expect(await closed.result).toBe(true);
    expect(closed.calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual(["/apis/batch/v1/namespaces/sluis/jobs"]);
    expect(closed.calls.at(-1)).toMatchObject({ method: "DELETE", path: expect.stringMatching(/\/jobs\/sluis-network-test-[a-z0-9]{6}\?propagationPolicy=Background$/) });
    expect(await tested("open\n").result).toBe(false);
  });

  it("can't tell when the image had nothing to try with, and says so", async () => {
    await expect(tested("unknown\n").result).rejects.toThrow("The test container couldn't tell");
  });

  it("says why its container didn't run: an image that doesn't come, or a quota, in the cluster's words; its Job is removed all the same", async () => {
    const noImage = { status: 200, body: { items: [{ metadata: { name: "sluis-network-test-x-abcde" }, status: { phase: "Pending", containerStatuses: [{ name: "network-test", state: { waiting: { reason: "ErrImagePull", message: "pull access denied" } } }] } }] } };
    const stuck = tested("", noImage);
    await expect(stuck.result).rejects.toThrow("The test container didn't run: pull access denied");
    expect(stuck.calls.at(-1)?.method).toBe("DELETE");
    await expect(tested("", "noPods", [[/^GET .*\/events\?/, "eventsQuota"]]).result).rejects.toThrow(/didn't run: Error creating: pods .* exceeded quota/);
  });

  it("gives up when its container doesn't finish in time", async () => {
    await expect(tested("", "noPods", [[/^GET .*\/events\?/, "accountMayNot"]]).result).rejects.toMatchObject({ problem: "silent", message: expect.stringContaining("didn't finish within") });
  });
});

describe("a kind tested from inside the cluster (PLAN.md M33)", () => {
  const POLICIES = "/apis/networking.k8s.io/v1/namespaces/sluis/networkpolicies";
  const running = { status: 200, body: { items: [{ metadata: { name: "sluis-kind-test-x-abcde" }, status: { phase: "Running", containerStatuses: [{ name: "kind-test", state: { running: {} } }] } }] } };
  const later = (work: () => void) => void setTimeout(work, 0);
  const argsOf = (stream: ScriptedStream) => new URL(`https://cluster${stream.path}`).searchParams.getAll("command");
  /** The cluster's answers, and the container's: what its look-up says, and what its tries say. */
  const tested = (said: { lookUp?: string; tries?: string }, test: Parameters<ReturnType<typeof terminalsOn>["testKind"]>[0], pods: Parameters<typeof replay>[0][number][1] = running) => {
    const { cluster, calls, streams } = replay([[/^POST .*\/jobs$/, "jobMade"], [/^POST .*\/networkpolicies$/, { status: 201, body: {} }], [/^GET .*\/pods\?/, pods], [/^DELETE .*\/jobs\//, "jobRemoved"]], {
      onStream: (stream) => later(() => (stream.says(1, argsOf(stream)[3] === "sluis-try" ? (said.tries ?? "") : (said.lookUp ?? "")), stream.ends({ code: 0 }))),
    });
    return { result: terminalsOn(cluster).testKind(test, { everyMs: 1, withinMs: 50, settleMs: 0 }), calls, streams };
  };

  it("is the test's small container, waiting to be tried in, with its own label and none of a terminal's", () => {
    const job = kindTestJobOf("sluis-kind-test-x") as Json;
    const pod = job.spec.template.spec as Json;
    expect(pod).toMatchObject({ automountServiceAccountToken: false, hostUsers: false, enableServiceLinks: false, restartPolicy: "Never" });
    expect(pod.containers).toEqual([expect.objectContaining({ name: "kind-test", image: NETWORK_TEST_IMAGE, command: ["sleep", "180"] })]);
    expect(job.spec.template.metadata.labels).toMatchObject({ "sluis/kind-test": "sluis-kind-test-x" });
    expect(JSON.stringify(job)).not.toContain("sluis/terminal");
    for (const word of ["envFrom", "volumes", "hostNetwork", "serviceAccountName"]) expect(JSON.stringify(job)).not.toContain(word);
  });

  it("has the kind's network as a start makes it, for the test's pod alone", () => {
    const network = { kind: "addresses" as const, to: [{ cidr: "192.168.64.1/32", port: 9931 }] };
    const policy = kindTestPolicyOf("sluis-kind-test-x", "uid-1", network) as Json;
    const start = networkPolicyOf({ ...SPEC, name: "sluis-kind-test-x", network }, "uid-1") as Json;
    expect(policy.spec.egress).toEqual(start.spec.egress);
    expect(policy.spec.podSelector).toEqual({ matchLabels: { "sluis/kind-test": "sluis-kind-test-x" } });
    expect(policy.metadata.ownerReferences).toEqual([expect.objectContaining({ kind: "Job", name: "sluis-kind-test-x", uid: "uid-1" })]);
  });

  it("makes the network first, looks the names up in the container, lets through what the list's names were found as, tries each address, and removes its Job", async () => {
    const choice = { network: "addresses" as const, addresses: ["192.168.64.1:9931", "model.example.com:443", "gone.example.com:443"] };
    const { result, calls, streams } = tested(
      { lookUp: "model.example.com 192.0.2.10\n", tries: "192.168.64.1:9931 reached\nmodel.example.com:443 silent\n" },
      { choice, tries: [{ host: "192.168.64.1", port: 9931 }, { host: "model.example.com", port: 443 }, { host: "gone.example.com", port: 443 }] },
    );
    expect(await result).toEqual([
      { host: "192.168.64.1", port: 9931, result: "reached" },
      { host: "model.example.com", port: 443, found: ["192.0.2.10"], result: "silent" },
      { host: "gone.example.com", port: 443, result: "not-found" },
    ]);
    expect(calls.map((call) => `${call.method} ${call.path.replace(/sluis-kind-test-[a-z0-9]{6}/, "the-test").replace(/\?.*$/, "")}`)).toEqual([
      `POST ${JOBS}`,
      `POST ${POLICIES}`,
      "GET /api/v1/namespaces/sluis/pods",
      `POST ${POLICIES}`,
      `DELETE ${JOBS}/the-test`,
    ]);
    // The second policy lets through what model.example.com was found as, on its port.
    expect((calls[3]?.body as Json).spec.egress).toEqual([{ to: [{ ipBlock: { cidr: "192.0.2.10/32" } }], ports: [{ protocol: "TCP", port: 443 }] }]);
    // Run in the test's own container: the look-up with the names, then the tries with only what can be tried.
    expect(streams.map((stream) => new URL(`https://cluster${stream.path}`).searchParams.get("container"))).toEqual(["kind-test", "kind-test"]);
    expect(argsOf(streams[0] as ScriptedStream).slice(3)).toEqual(["sluis-look-up", "model.example.com", "gone.example.com"]);
    expect(argsOf(streams[1] as ScriptedStream).slice(3)).toEqual(["sluis-try", "192.168.64.1:9931", "model.example.com:443"]);
  });

  it("says why its container didn't come up, and removes its Job all the same", async () => {
    const noImage = { status: 200, body: { items: [{ metadata: { name: "sluis-kind-test-x-abcde" }, status: { phase: "Pending", containerStatuses: [{ name: "kind-test", state: { waiting: { reason: "ErrImagePull", message: "pull access denied" } } }] } }] } };
    const stuck = tested({}, { choice: { network: "internet", addresses: [] }, tries: [{ host: "203.0.113.5", port: 443 }] }, noImage);
    await expect(stuck.result).rejects.toThrow("The test container didn't run: pull access denied");
    expect(stuck.calls.at(-1)?.method).toBe("DELETE");
    await expect(tested({}, { choice: { network: "internet", addresses: [] }, tries: [] }, "noPods").result).rejects.toMatchObject({ problem: "silent" });
  });

  it("tries with nc: reached, refused at once, or no answer after waiting", async () => {
    let script = "";
    const { result } = tested({}, { choice: { network: "internet", addresses: [] }, tries: [{ host: "203.0.113.5", port: 443 }] });
    // The script as it was sent, read from a stream that answered nothing: the try's line is missing, so it's no answer.
    expect(await result).toEqual([{ host: "203.0.113.5", port: 443, result: "silent" }]);
    const captured = replay([[/^POST .*\/jobs$/, "jobMade"], [/^POST /, { status: 201, body: {} }], [/^GET .*\/pods\?/, running], [/^DELETE /, "jobRemoved"]], {
      onStream: (stream) => ((script = argsOf(stream)[2] ?? ""), later(() => stream.ends({ code: 0 }))),
    });
    await terminalsOn(captured.cluster).testKind({ choice: { network: "internet", addresses: [] }, tries: [{ host: "203.0.113.5", port: 443 }] }, { everyMs: 1, withinMs: 50, settleMs: 0 });
    const bin = mkdtempSync(path_.join(tmpdir(), "sluis-try-"));
    const program = (name: string, text: string) => writeFileSync(path_.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
    try {
      // nc reaches port 1, is refused on 2, and waits out its three seconds on 3; date counts how long, as busybox's does.
      program("nc", 'case "$5" in 1) exit 0;; 2) exit 1;; *) echo waited > "$(dirname "$0")/waited"; exit 1;; esac');
      program("date", 'if [ -e "$(dirname "$0")/waited" ]; then rm "$(dirname "$0")/waited"; echo 103; else echo 100; fi');
      const ran = spawnSync("/bin/sh", ["-c", script, "sluis-try", "192.0.2.1:1", "192.0.2.1:2", "192.0.2.1:3"], { env: { PATH: `${bin}:/bin:/usr/bin` } });
      expect(ran.stdout.toString()).toBe("192.0.2.1:1 reached\n192.0.2.1:2 refused\n192.0.2.1:3 silent\n");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});

