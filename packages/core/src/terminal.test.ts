/** A terminal's shared shapes and words (terminal.ts; PLAN.md M31). */
import { describe, expect, it } from "vitest";
import { endWords, firstLines, inListOrder, terminalIsThere, terminalName, terminalNetworkLine, terminalSchema, terminalStartSchema, terminalsWantingMe, terminalTakesInput, type Terminal } from "./terminal";

const terminal = (over: Partial<Terminal> = {}): Terminal =>
  terminalSchema.parse({
    id: "abc123defg",
    kind: "Shell",
    image: "docker.io/library/debian:13",
    command: "bash",
    network: "addresses",
    addresses: [],
    context: "minikube",
    namespace: "sluis",
    secrets: [],
    folders: [],
    hasTask: false,
    state: "running",
    startedAt: "2026-12-13T10:00:00.000Z",
    wantsMe: false,
    ...over,
  });
const shop14 = { id: "jira:jira/SHOP-14", displayId: "SHOP-14", title: "Show the delivery date", system: "jira", type: "Story", kind: "story" } as const;

describe("a start", () => {
  it("is a kind and a cluster by name, with nothing else unless I chose it", () => {
    expect(terminalStartSchema.parse({ kind: "Shell", context: "minikube" })).toEqual({ kind: "Shell", context: "minikube", folders: [], without: [], secrets: [] });
  });

  it("names its secrets and never holds one, and knows no key it wasn't told of", () => {
    const start = terminalStartSchema.parse({ kind: "Shell", context: "minikube", secrets: [{ as: "OPENAI_API_KEY", secret: "qwen-code" }], without: ["CLAUDE_CODE_OAUTH_TOKEN"] });
    expect(start.secrets).toEqual([{ as: "OPENAI_API_KEY", secret: "qwen-code" }]);
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", image: "docker.io/evil" }).success).toBe(false);
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", secrets: [{ as: "SLUIS_GO", secret: "x" }] }).success).toBe(false);
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", secrets: [{ as: "A", secret: "x", value: "the-token" }] }).success).toBe(false);
  });

  it("takes at most eight folders", () => {
    const folders = Array.from({ length: 9 }, (_, index) => ({ path: `/repos/${index}` }));
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", folders }).success).toBe(false);
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", folders: folders.slice(0, 8) }).success).toBe(true);
  });
});

describe("a start's network", () => {
  it("is the kind's unless chosen, and a list of addresses and names for the addresses listed", () => {
    const base = { kind: "Shell", context: "sluis-minikube" };
    expect(terminalStartSchema.parse(base)).not.toHaveProperty("network");
    // None listed is a choice too: it reaches nothing.
    expect(terminalStartSchema.parse({ ...base, network: "addresses", addresses: [] })).toMatchObject({ network: "addresses", addresses: [] });
    expect(terminalStartSchema.safeParse({ ...base, network: "none" }).success).toBe(false);
    expect(terminalStartSchema.parse({ ...base, network: "addresses", addresses: ["model.example.com:443", "192.0.2.0/24"] }).addresses).toEqual(["model.example.com:443", "192.0.2.0/24"]);
    expect(terminalStartSchema.safeParse({ ...base, network: "addresses", addresses: ["*.example.com"] }).error?.issues[0]?.message).toBe("*.example.com: a name with * in it can't be looked up. List each name.");
    expect(terminalStartSchema.safeParse({ ...base, network: "everything" }).success).toBe(false);
  });
});

describe("my own words for a start", () => {
  it("are New terminal's Context, at most 8,000 characters", () => {
    expect(terminalStartSchema.parse({ kind: "Shell", context: "minikube", words: "Look at the cart." })).toMatchObject({ words: "Look at the cart." });
    expect(terminalStartSchema.safeParse({ kind: "Shell", context: "minikube", words: "x".repeat(8_001) }).error?.issues[0]?.message).toBe("Context holds at most 8,000 characters. Say it shorter, or put the rest in a file you copy in.");
  });
});

describe("the list", () => {
  it("has the ones that still run first, and the newest first within each", () => {
    const listed = inListOrder([
      terminal({ id: "ended-new", state: "ended", startedAt: "2026-12-13T12:00:00.000Z" }),
      terminal({ id: "running-old", state: "running", startedAt: "2026-12-13T08:00:00.000Z" }),
      terminal({ id: "starting", state: "starting", startedAt: "2026-12-13T09:00:00.000Z" }),
      terminal({ id: "gone", state: "gone", startedAt: "2026-12-13T11:00:00.000Z" }),
    ]);
    expect(listed.map((one) => one.id)).toEqual(["starting", "running-old", "ended-new", "gone"]);
  });

  it("names a terminal by its item, or else by its kind", () => {
    expect(terminalName(terminal())).toBe("Shell");
    expect(terminalName(terminal({ item: shop14 }))).toBe("SHOP-14 Show the delivery date");
  });

  it("counts the ones that want me", () => {
    expect(terminalsWantingMe([terminal(), terminal({ wantsMe: true }), terminal({ state: "ended", wantsMe: true })])).toBe(2);
  });

  it("knows which are still on their cluster and which can be typed to", () => {
    expect(["starting", "running", "ended", "failed", "gone"].map((state) => terminalIsThere(state as Terminal["state"]))).toEqual([true, true, true, true, false]);
    expect(["starting", "running", "ended", "failed", "gone"].map((state) => terminalTakesInput(state as Terminal["state"]))).toEqual([true, true, true, false, false]);
  });
});

describe("sluis's first lines on a terminal's screen", () => {
  it("say what it was given, with secrets by the names its programs see", () => {
    const lines = firstLines(
      terminal({
        item: shop14,
        hasTask: true,
        network: "internet",
        secrets: [
          { as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" },
          { as: "GH_TOKEN", secret: "github.read" },
        ],
        folders: [{ name: "shop", path: "/Users/me/repos/shop", files: 1214, bytes: 3_100_000 }],
        configFiles: ["~/.claude/settings.json"],
      }),
    );
    expect(lines).toEqual([
      "[sluis] Image    docker.io/library/debian:13",
      "[sluis] Task     /sluis/task.md, from SHOP-14",
      "[sluis] Config   ~/.claude/settings.json",
      "[sluis] Copy     /workspace/shop (1,214 files, 3.1 MB)",
      "[sluis] Secrets  CLAUDE_CODE_OAUTH_TOKEN, GH_TOKEN",
      "[sluis] Network  the internet",
    ]);
    // The name a secret has in Settings is the page's to show, not the container's screen's.
    expect(lines.join("\n")).not.toContain("claude-code");
  });

  it("say so when nothing went in, and what the task's file left out", () => {
    // With no task, its file says so, since a harness's command reads it.
    expect(firstLines(terminal())).toEqual(["[sluis] Image    docker.io/library/debian:13", "[sluis] Task     none, which /sluis/task.md says", "[sluis] Copy     nothing: /workspace is empty", "[sluis] Secrets  none", "[sluis] Network  nothing: no address is listed"]);
    expect(firstLines(terminal({ secrets: [{ as: "TOKEN", secret: "one" }], fileSecrets: ["chat.key"] }))).toContain("[sluis] Secrets  TOKEN, chat.key in a config file");
    expect(firstLines(terminal({ item: shop14, hasTask: true }), ["3 comments are left out."])[1]).toBe("[sluis] Task     /sluis/task.md, from SHOP-14. 3 comments are left out.");
    // From a proposal of the agent's that names no item.
    expect(firstLines(terminal({ hasTask: true }))[1]).toBe("[sluis] Task     /sluis/task.md");
    expect(firstLines(terminal({ folders: [{ name: "one", path: "/one", files: 1, bytes: 12 }] }))[2]).toBe("[sluis] Copy     /workspace/one (1 file, 12 B)");
    // sluis's MCP server, where its program finds it; nothing when it's off.
    expect(firstLines(terminal({ mcp: { sluis: ["search_work_items", "get_work_item"] } })).at(-1)).toBe("[sluis] MCP      sluis's MCP server (2 of 11 tools), in /sluis/mcp.json");
    expect(firstLines(terminal({ mcp: { playwright: ["browser_navigate"], sluis: ["get_work_item"], search: ["a", "b"] } })).at(-1)).toBe(
      "[sluis] MCP      sluis's MCP server (1 of 11 tools), playwright (1 tool), search (2 tools), in /sluis/mcp.json",
    );
    expect(firstLines(terminal()).join("\n")).not.toContain("MCP");
    // The addresses listed, each name with the addresses it had when it started.
    const listed = terminal({ network: "addresses", addresses: ["model.example.com:443", "192.0.2.0/24"] });
    expect(firstLines(listed, [], new Map([["model.example.com", ["192.0.2.10", "192.0.2.11"]]]))).toContain("[sluis] Network  the addresses listed: model.example.com:443 (192.0.2.10, 192.0.2.11), 192.0.2.0/24");
    expect(firstLines(listed, [], new Map([["model.example.com", []]]))).toContain("[sluis] Network  the addresses listed: model.example.com:443 (not found in the container), 192.0.2.0/24");
    expect(firstLines(terminal({ network: "internet" }))).toContain("[sluis] Network  the internet");
    expect(firstLines(terminal({ network: "addresses", addresses: [] }))).toContain("[sluis] Network  nothing: no address is listed");
  });
});

describe("what's said over a terminal of its network", () => {
  const line = (change: Partial<Terminal>, clusterHeld?: boolean) => terminalNetworkLine(terminal(change), clusterHeld);

  it("says it isn't allowed on the internet, only where its cluster makes that so", () => {
    expect(line({ networkHeld: true })).toEqual({ held: true, text: "Not allowed on the internet: it reaches nothing outside its container." });
    expect(line({ network: "addresses", addresses: ["192.168.64.1:9931", "model.example.com:443"], networkHeld: true })?.text).toBe("Not allowed on the internet: it reaches only 192.168.64.1:9931, model.example.com:443.");
    // Before its own check, or when that couldn't tell, its cluster's last test counts; its own check goes first.
    expect(line({}, true)).toMatchObject({ held: true });
    expect(line({})).toBeUndefined();
    expect(line({ networkHeld: false }, true)).toEqual({ held: false, text: "minikube doesn't hold it to its network, so it can reach anything, the internet too." });
  });

  it("says that its MCP servers go another way, and nothing with the internet chosen", () => {
    expect(line({ networkHeld: true, mcp: { fetch: ["fetch"] } })?.text).toContain("What its MCP servers reach goes through sluis, not its network.");
    for (const networkHeld of [true, false]) expect(line({ network: "internet", networkHeld })).toBeUndefined();
  });
});

describe("how a terminal's end reads", () => {
  it("says the code only when it isn't zero, and why when sluis or I ended it", () => {
    expect(endWords({ exitCode: 0 })).toBe("Ended");
    expect(endWords({})).toBe("Ended");
    expect(endWords({ exitCode: 2 })).toBe("Ended with code 2");
    expect(endWords({ exitCode: 143, stopped: true })).toBe("Stopped");
    expect(endWords({ exitCode: 143, ranTooLong: true, stopped: true })).toBe("Ended: it ran as long as its pod may");
  });
});
