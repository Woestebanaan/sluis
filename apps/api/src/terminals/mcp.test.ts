/**
 * sluis's side of a terminal's MCP servers (mcp.ts): which sessions it takes, what goes to the
 * server and what comes back, and how a session ends. The container's side is a stand-in here;
 * packages/clusters' mcp.test.ts runs it for real.
 */
import type { ContainerStream, McpOpening, TerminalCluster } from "@planner/clusters";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { agentMcp, relayMcp, type McpAnswer } from "./mcp";

const TOKEN = "a".repeat(64);

interface FakeStream extends ContainerStream {
  /** What the program writes, as the session's exec passes it on: text, or bytes as they came. */
  say(channel: 1 | 2, text: string | Buffer): void;
  written: string[];
  inputEnded: boolean;
  wasClosed: boolean;
}

function fakeStream(): FakeStream {
  let listener: (channel: 1 | 2, data: Buffer) => void = () => undefined;
  const stream: FakeStream = {
    opened: Promise.resolve(),
    closed: new Promise(() => undefined),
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

/** A container whose side of the hold is played by the test: it opens sessions, and sees what's refused. */
function fakeContainer() {
  let open: (opening: McpOpening) => void = () => undefined;
  const sessions = new Map<string, FakeStream>();
  const refused: { session: string; words: string }[] = [];
  let held = true;
  const cluster = {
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
  return { cluster, open: (opening: McpOpening) => open(opening), sessions, refused, held: () => held };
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
