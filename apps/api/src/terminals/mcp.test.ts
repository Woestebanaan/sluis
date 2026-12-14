/**
 * sluis's side of a terminal's MCP servers (mcp.ts): which sessions it takes, what goes to the
 * server and what comes back, and how a session ends. The container's side is a stand-in here;
 * packages/clusters' mcp.test.ts runs it for real.
 */
import type { ContainerStream, McpCommand, McpOpening, TerminalCluster } from "@planner/clusters";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { SESSION_END } from "@planner/clusters";
import { agentMcp, relayMcp, type McpAnswer, type McpOpen, type McpPassage } from "./mcp";

const TOKEN = "a".repeat(64);

interface FakeStream extends ContainerStream {
  /** What the program writes, as the session's exec passes it on: text, or bytes as they came. */
  say(channel: 1 | 2, text: string | Buffer): void;
  written: string[];
  inputEnded: boolean;
  wasClosed: boolean;
  /** Its exec ends, with the code the cluster said. */
  end(code?: number): void;
}

function fakeStream(): FakeStream {
  let listener: (channel: 1 | 2, data: Buffer) => void = () => undefined;
  let over: (end: { code?: number }) => void = () => undefined;
  const stream: FakeStream = {
    opened: Promise.resolve(),
    closed: new Promise((resolve) => (over = resolve)),
    end: (code) => over(code === undefined ? {} : { code }),
    onOutput: (take) => void (listener = take),
    write: async (data) => void stream.written.push(data.toString()),
    resize: () => undefined,
    endInput: () => void (stream.inputEnded = true),
    pause: () => undefined,
    resume: () => undefined,
    close: () => void (stream.wasClosed = true),
    say: (channel, text) => listener(channel, Buffer.isBuffer(text) ? text : Buffer.from(text)),
    written: [],
    inputEnded: false,
    wasClosed: false,
  };
  return stream;
}

/** A container whose side of the hold is played by the test: it opens sessions, sees what's refused, and plays each server sluis starts in it. */
function fakeContainer() {
  let open: (opening: McpOpening) => void = () => undefined;
  const sessions = new Map<string, FakeStream>();
  const refused: { session: string; words: string }[] = [];
  const started: { command: McpCommand; stream: FakeStream }[] = [];
  let held = true;
  const cluster = {
    mcpServe: (_pod: string, command: McpCommand) => {
      const stream = fakeStream();
      started.push({ command, stream });
      return stream;
    },
    holdMcp: (_pod: string, onOpening: (opening: McpOpening) => void) => {
      open = onOpening;
      return { ready: Promise.resolve(undefined), ended: new Promise<void>(() => undefined), stop: () => void (held = false) };
    },
    mcpSession: (_pod: string, session: string) => {
      const stream = fakeStream();
      sessions.set(session, stream);
      return stream;
    },
    refuseMcp: async (_pod: string, session: string, words: string) => void refused.push({ session, words }),
  } as unknown as TerminalCluster;
  return { cluster, open: (opening: McpOpening) => open(opening), sessions, refused, started, held: () => held };
}

/** A passage to a server at an address, played by the test: what sluis sent it, and a way to answer. */
function fakePassage() {
  let listener: (message: Record<string, unknown>) => void = () => undefined;
  let over: () => void = () => undefined;
  const passage = {
    got: [] as Record<string, unknown>[],
    wasClosed: false,
    send: async (message: Record<string, unknown>) => void passage.got.push(message),
    onMessage: (take: (message: Record<string, unknown>) => void) => void (listener = take),
    closed: new Promise<void>((resolve) => (over = resolve)),
    close: async () => {
      passage.wasClosed = true;
      over();
    },
    answer: (message: Record<string, unknown>) => listener(message),
  };
  return passage satisfies McpPassage;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const line = (message: unknown) => `${JSON.stringify(message)}\n`;
const sent = (stream: FakeStream) => stream.written.join("").split("\n").filter(Boolean).map((text) => JSON.parse(text) as Record<string, unknown>);

describe("a terminal's MCP sessions (PLAN.md M31)", () => {
  it("takes a session with the token for a server that's on, and passes each message on with the terminal's name and the version agreed on", async () => {
    const container = fakeContainer();
    const asked: Parameters<McpAnswer>[0][] = [];
    const answer: McpAnswer = async (ask) => {
      asked.push(ask);
      const message = JSON.parse(ask.message) as { id?: number; method: string };
      if (message.id === undefined) return { status: 202, body: "" };
      if (message.method === "initialize") return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18" } }) };
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "query_items" }] } }) };
    };
    relayMcp(container.cluster, "pod", { mcp: { sluis: ["search_work_items"] }, token: TOKEN, answer, terminal: "SHOP-14 Fix the checkout" });
    container.open({ session: "s.Ab12Cd34", server: "sluis", token: TOKEN });
    const stream = container.sessions.get("s.Ab12Cd34");
    if (!stream) throw new Error("The session wasn't taken.");

    stream.say(1, line({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
    await settle();
    // Two at once, in one piece, and one cut in two.
    const list = line({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    stream.say(1, `${line({ jsonrpc: "2.0", method: "notifications/initialized" })}${list.slice(0, 10)}`);
    stream.say(1, list.slice(10));
    await settle();

    expect(asked.map((ask) => [JSON.parse(ask.message).method, ask.protocolVersion])).toEqual([
      ["initialize", undefined],
      ["notifications/initialized", "2025-06-18"],
      ["tools/list", "2025-06-18"],
    ]);
    expect(asked.every((ask) => ask.server === "sluis" && ask.terminal === "SHOP-14 Fix the checkout" && ask.tools.join() === "search_work_items")).toBe(true);
    // A notification has no answer; each request has one line back.
    expect(sent(stream).map((message) => message.id)).toEqual([1, 2]);
    expect(container.refused).toEqual([]);
  });

  it("reads a character whose bytes come in two pieces whole", async () => {
    const container = fakeContainer();
    const asked: string[] = [];
    relayMcp(container.cluster, "pod", { mcp: { sluis: ["propose_changes"] }, token: TOKEN, answer: async (ask) => (asked.push(ask.message), { status: 202, body: "" }), terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "sluis", token: TOKEN });
    const stream = container.sessions.get("s.Ab12Cd34");
    if (!stream) throw new Error("The session wasn't taken.");
    const title = "Toon de levertijd – één regel";
    const bytes = Buffer.from(line({ jsonrpc: "2.0", method: "notifications/message", params: { title } }));
    // Cut inside the first é, between its two bytes.
    const cut = bytes.indexOf(Buffer.from("é")) + 1;
    stream.say(1, bytes.subarray(0, cut));
    stream.say(1, bytes.subarray(cut));
    await settle();
    expect(asked.map((message) => (JSON.parse(message) as { params: { title: string } }).params.title)).toEqual([title]);
  });

  it("refuses a session with another token, for a server that's off, or past the most at once, in words the program shows", async () => {
    const container = fakeContainer();
    relayMcp(container.cluster, "pod", { mcp: { sluis: ["search_work_items"] }, token: TOKEN, answer: async () => ({ status: 202, body: "" }), terminal: "Shell" });
    container.open({ session: "s.Wrong123", server: "sluis", token: "b".repeat(64) });
    container.open({ session: "s.Other123", server: "github", token: TOKEN });
    for (let index = 0; index < 9; index++) container.open({ session: `s.Many${index}xyz`, server: "sluis", token: TOKEN });
    await settle();
    expect(container.refused.map((one) => one.session)).toEqual(["s.Wrong123", "s.Other123", "s.Many8xyz"]);
    expect(container.refused[0]?.words).toMatch(/SLUIS_MCP_TOKEN in this terminal isn't the one sluis gave it/);
    expect(container.refused[1]?.words).toBe("An MCP server named github isn't on for this terminal. It has: sluis's MCP server.");
    expect(container.refused[2]?.words).toMatch(/8 MCP sessions open already/);
    expect(container.sessions.size).toBe(8);

    const off = fakeContainer();
    relayMcp(off.cluster, "pod", { mcp: {}, token: TOKEN, answer: async () => ({ status: 202, body: "" }), terminal: "Shell" });
    off.open({ session: "s.Ab12Cd34", server: "sluis", token: TOKEN });
    await settle();
    expect(off.refused[0]?.words).toBe("sluis's MCP server isn't on for this terminal.");
  });

  it("answers a line that isn't JSON, a server that doesn't answer and one that refuses with an error for that message", async () => {
    const container = fakeContainer();
    const answer: McpAnswer = async (ask) => {
      const message = JSON.parse(ask.message) as { id: number };
      if (message.id === 1) throw new Error("connection refused");
      return { status: 401, body: JSON.stringify({ error: "This agent only answers the app that started it." }) };
    };
    relayMcp(container.cluster, "pod", { mcp: { sluis: ["search_work_items"] }, token: TOKEN, answer, terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "sluis", token: TOKEN });
    const stream = container.sessions.get("s.Ab12Cd34");
    if (!stream) throw new Error("The session wasn't taken.");
    stream.say(1, "not json\n");
    stream.say(1, line({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    stream.say(1, line({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
    await settle();
    const errors = sent(stream).map((message) => [message.id, (message.error as { code: number; message: string }).code, (message.error as { message: string }).message]);
    expect(errors).toEqual([
      [null, -32700, "That line isn't JSON. Each message is one line of JSON."],
      [1, -32603, "sluis's MCP server doesn't answer right now. Try again in a moment."],
      [2, -32603, "This agent only answers the app that started it."],
    ]);
  });

  it("ends its side once the program's side ended and every answer is written, and stop lets go of every session", async () => {
    const container = fakeContainer();
    let finish: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const answer: McpAnswer = async (ask) => {
      await slow;
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: (JSON.parse(ask.message) as { id: number }).id, result: {} }) };
    };
    const relay = relayMcp(container.cluster, "pod", { mcp: { sluis: ["search_work_items"] }, token: TOKEN, answer, terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "sluis", token: TOKEN });
    const stream = container.sessions.get("s.Ab12Cd34");
    if (!stream) throw new Error("The session wasn't taken.");
    stream.say(1, line({ jsonrpc: "2.0", id: 5, method: "tools/call" }));
    stream.say(1, "\nsluis:end-of-session\n");
    await settle();
    expect(stream.inputEnded).toBe(false);
    finish();
    await settle();
    expect(sent(stream).map((message) => message.id)).toEqual([5]);
    expect(stream.inputEnded).toBe(true);

    container.open({ session: "s.Second12", server: "sluis", token: TOKEN });
    relay.stop();
    expect(container.sessions.get("s.Second12")?.wasClosed).toBe(true);
    expect(container.held()).toBe(false);
  });

  it("sends a message to the agent with its token, the terminal's name and the tools that are on, which only sluis sets", async () => {
    let got: { headers: IncomingHttpHeaders; body: string } | undefined;
    const agent = createServer((request, response) => {
      let body = "";
      request.on("data", (piece: Buffer) => (body += piece.toString()));
      request.on("end", () => {
        got = { headers: request.headers, body };
        response.writeHead(200, { "content-type": "application/json" }).end('{"jsonrpc":"2.0","id":1,"result":{}}');
      });
    });
    await new Promise<void>((resolve) => agent.listen(0, "127.0.0.1", resolve));
    try {
      const base = `http://127.0.0.1:${(agent.address() as AddressInfo).port}`;
      const answer = agentMcp({ url: () => base, headers: { "x-agent-token": "the-agent's" } });
      const message = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
      expect(await answer({ server: "sluis", tools: ["search_work_items", "get_work_item"], message, protocolVersion: "2025-06-18", terminal: "SHOP-14 Fix the checkout" })).toEqual({ status: 200, body: '{"jsonrpc":"2.0","id":1,"result":{}}' });
      expect(got?.body).toBe(message);
      expect(got?.headers["x-agent-token"]).toBe("the-agent's");
      expect(got?.headers["x-sluis-terminal"]).toBe("SHOP-14%20Fix%20the%20checkout");
      expect(got?.headers["x-sluis-mcp-tools"]).toBe("search_work_items,get_work_item");
      expect(got?.headers["mcp-protocol-version"]).toBe("2025-06-18");
    } finally {
      agent.close();
    }
  });
});

describe("a server I added, in a terminal (PLAN.md M32)", () => {
  const TOOLS = { tools: ["browser_navigate", "browser_snapshot", "browser_run_code_unsafe"].map((name) => ({ name, inputSchema: { type: "object" } })) };

  it("starts one that has a command in the container, and leaves out the tools I didn't tick both ways", async () => {
    const container = fakeContainer();
    const open: McpOpen = async () => ({ how: "command", command: { command: "playwright-mcp", args: ["--headless"], env: { TOKEN: "made-up-secret" } }, hide: new Map([["made-up-secret", "pw-key"]]) });
    relayMcp(container.cluster, "pod", { mcp: { playwright: ["browser_navigate", "browser_snapshot"] }, token: TOKEN, open, terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "playwright", token: TOKEN });
    const program = container.sessions.get("s.Ab12Cd34");
    if (!program) throw new Error("The session wasn't taken.");
    program.say(1, line({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
    program.say(1, line({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
    program.say(1, line({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "browser_navigate", arguments: { url: "https://example.com" } } }));
    program.say(1, line({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "browser_run_code_unsafe", arguments: {} } }));
    await settle();

    // Started by its command, with its environment, once for the session.
    expect(container.started.map((one) => one.command)).toEqual([{ command: "playwright-mcp", args: ["--headless"], env: { TOKEN: "made-up-secret" } }]);
    const server = container.started[0]!.stream;
    // The call of a tool I didn't tick never reached it, and was answered that it isn't on.
    expect(sent(server).map((message) => message.id)).toEqual([1, 2, 3]);
    expect(sent(program)).toEqual([{ jsonrpc: "2.0", id: 4, error: { code: -32602, message: "playwright's browser_run_code_unsafe isn't switched on for this terminal. Its tools that are on: browser_navigate, browser_snapshot." } }]);

    server.say(1, line({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-11-25" } }) + line({ jsonrpc: "2.0", id: 2, result: TOOLS }));
    // A request of the server's own goes to the program, and its answer back.
    server.say(1, line({ jsonrpc: "2.0", id: "s-1", method: "roots/list" }));
    server.say(1, line({ jsonrpc: "2.0", id: 3, result: { content: [{ type: "text", text: "Opened" }] } }));
    await settle();
    program.say(1, line({ jsonrpc: "2.0", id: "s-1", result: { roots: [] } }));
    await settle();
    const answers = sent(program);
    expect(answers.find((message) => message.id === 2)).toEqual({ jsonrpc: "2.0", id: 2, result: { tools: TOOLS.tools.slice(0, 2) } });
    expect(answers.find((message) => message.id === "s-1")).toEqual({ jsonrpc: "2.0", id: "s-1", method: "roots/list" });
    expect(answers.find((message) => message.id === 3)).toMatchObject({ result: { content: [{ text: "Opened" }] } });
    expect(sent(server).at(-1)).toEqual({ jsonrpc: "2.0", id: "s-1", result: { roots: [] } });

    // It ends while a request waits: the program is told why, with a secret's value put back as its name, and the session ends.
    program.say(1, line({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "browser_snapshot" } }));
    await settle();
    server.say(2, "Error: the key made-up-secret was refused\n");
    server.end(1);
    await settle();
    expect(sent(program).at(-1)).toEqual({ jsonrpc: "2.0", id: 5, error: { code: -32603, message: "playwright ended with code 1: Error: the key ${secret:pw-key} was refused" } });
    expect(program.written.join("")).not.toContain("made-up-secret");
    expect(program.inputEnded).toBe(true);
  });

  it("says when its command isn't in the image", async () => {
    const container = fakeContainer();
    relayMcp(container.cluster, "pod", { mcp: { playwright: ["browser_navigate"] }, token: TOKEN, open: async () => ({ how: "command", command: { command: "playwright-mcp", args: [], env: {} }, hide: new Map() }), terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "playwright", token: TOKEN });
    const program = container.sessions.get("s.Ab12Cd34")!;
    program.say(1, line({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
    await settle();
    container.started[0]!.stream.say(2, "sh: exec: playwright-mcp: not found\n");
    container.started[0]!.stream.end(127);
    await settle();
    expect(sent(program)).toEqual([{ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "playwright couldn't start in this container: sh: exec: playwright-mcp: not found" } }]);
  });

  it("reaches one at an address through a passage, in the order the program wrote, and ends once the program's last question is answered", async () => {
    const container = fakeContainer();
    const passage = fakePassage();
    let opened: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => (opened = resolve));
    const asked: string[] = [];
    const open: McpOpen = async (server) => {
      asked.push(server);
      await ready;
      return { how: "address", passage };
    };
    relayMcp(container.cluster, "pod", { mcp: { search: ["search"] }, token: TOKEN, open, terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "search", token: TOKEN });
    const program = container.sessions.get("s.Ab12Cd34")!;
    // Before the way is open: they wait for it, in their order.
    program.say(1, line({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + line({ jsonrpc: "2.0", method: "notifications/initialized" }) + line({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
    await settle();
    expect(passage.got).toEqual([]);
    opened();
    await settle();
    expect(asked).toEqual(["search"]);
    expect(passage.got.map((message) => message.method)).toEqual(["initialize", "notifications/initialized", "tools/list"]);
    passage.answer({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "search" }, { name: "fetch" }] } });
    passage.answer({ jsonrpc: "2.0", id: 1, result: {} });
    await settle();
    expect(sent(program).find((message) => message.id === 2)).toEqual({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "search" }] } });

    // The program asks once more and ends: the passage stays until the answer is there.
    program.say(1, `${line({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search", arguments: { q: "x" } } })}${SESSION_END}\n`);
    await settle();
    expect(passage.wasClosed).toBe(false);
    expect(program.inputEnded).toBe(false);
    passage.answer({ jsonrpc: "2.0", id: 3, result: { content: [] } });
    await settle();
    expect(sent(program).at(-1)).toMatchObject({ id: 3 });
    expect(passage.wasClosed).toBe(true);
    expect(program.inputEnded).toBe(true);
  });

  it("answers each request with why when the way can't be opened, and takes no batch", async () => {
    const container = fakeContainer();
    relayMcp(container.cluster, "pod", { mcp: { search: ["search"] }, token: TOKEN, open: async () => Promise.reject(new Error("No secret is saved as search-key.")), terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "search", token: TOKEN });
    const program = container.sessions.get("s.Ab12Cd34")!;
    program.say(1, line([{ jsonrpc: "2.0", id: 9, method: "tools/list" }]));
    program.say(1, line({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }));
    await settle();
    expect(sent(program)).toEqual([
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "sluis passes one message at a time: a batch isn't taken." } },
      { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "search couldn't be reached: No secret is saved as search-key." } },
    ]);
    expect(program.inputEnded).toBe(true);
  });

  it("refuses a session of a server I added that isn't on, and of one sluis can't reach from here", async () => {
    const container = fakeContainer();
    relayMcp(container.cluster, "pod", { mcp: { sluis: ["list_tags"], search: ["search"] }, token: TOKEN, answer: async () => ({ status: 202, body: "" }), terminal: "Shell" });
    container.open({ session: "s.Ab12Cd34", server: "playwright", token: TOKEN });
    container.open({ session: "s.Bb12Cd34", server: "search", token: TOKEN });
    await settle();
    expect(container.refused).toEqual([
      { session: "s.Ab12Cd34", words: "An MCP server named playwright isn't on for this terminal. It has: sluis's MCP server, search." },
      { session: "s.Bb12Cd34", words: "sluis can't reach search from here." },
    ]);
  });
});
