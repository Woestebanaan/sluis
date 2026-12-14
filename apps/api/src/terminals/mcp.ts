/**
 * sluis's side of the MCP servers it passes through to a terminal (PLAN.md M31, "sluis's MCP
 * server in a terminal"). While sluis holds a running terminal whose servers are on, it holds
 * the container's side too (packages/clusters' mcp.ts): each session a program opens there is
 * taken here, checked, and its messages are passed to the server's endpoint as they come, one
 * HTTP request each, with the answers written back as lines.
 *
 * What a session reaches is the `answer` it's given, and nothing else: in the desktop app the
 * agent's MCP endpoint, which reads work items and drafts and never applies (CLAUDE.md, rule 3).
 * A session is taken only with the token sluis put into the terminal's Secret, for a server
 * that's on for that terminal, and each message goes with the tools that are on for it, which
 * the server offers alone. Nothing here keeps or logs what a session says.
 */
import { timingSafeEqual } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { SESSION_END, type ContainerStream, type McpHold, type McpOpening, type TerminalCluster } from "@planner/clusters";
import { MCP_TERMINAL_HEADER, MCP_TOOLS_HEADER, mcpServersOn, mcpToolsOn, TERMINAL_MCP_SERVERS, TERMINAL_MCP_WORDS, type TerminalMcp, type TerminalMcpServer } from "@planner/core";

/** One message to a server's endpoint, as its HTTP answer: status and body. The tools it may reach, the protocol's version once a session agreed on one, and the terminal's name, which its drafts say. */
export type McpAnswer = (ask: { server: TerminalMcpServer; tools: readonly string[]; message: string; protocolVersion?: string; terminal: string }) => Promise<{ status: number; body: string }>;

export interface McpRelay {
  /** Settles once the container's side is there: nothing then, or why it can't be. */
  ready: Promise<string | undefined>;
  /** Resolves when the hold is over. */
  ended: Promise<void>;
  stop(): void;
}

/** At most this many sessions at once in one terminal, and messages under way in one session. */
const MOST_SESSIONS = 8;
const MOST_UNDER_WAY = 16;
/** The longest line a session takes: a message longer than this ends it. */
const LONGEST_LINE = 8 * 1024 * 1024;

const sameToken = (got: string, want: string) => {
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

const isServer = (name: string): name is TerminalMcpServer => (TERMINAL_MCP_SERVERS as readonly string[]).includes(name);

/** A JSON-RPC error for a message that had an id. */
const errorLine = (id: unknown, code: number, message: string) => `${JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } })}\n`;

/** Holds a terminal's MCP servers until stopped: takes each session, or says why not. */
export function relayMcp(cluster: TerminalCluster, pod: string, options: { mcp: TerminalMcp; token: string; answer: McpAnswer; terminal: string }): McpRelay {
  const sessions = new Set<ContainerStream>();
  const servers = mcpServersOn(options.mcp);
  let stopped = false;

  const refuse = (session: string, words: string) => void cluster.refuseMcp(pod, session, words).catch(() => undefined);

  const take = (opening: McpOpening) => {
    if (stopped) return;
    if (!sameToken(opening.token, options.token)) {
      refuse(opening.session, "SLUIS_MCP_TOKEN in this terminal isn't the one sluis gave it, so its MCP server doesn't answer. Leave it as sluis set it.");
      return;
    }
    if (!isServer(opening.server) || !servers.includes(opening.server)) {
      const on = servers.map((server) => TERMINAL_MCP_WORDS[server].label).join(", ");
      refuse(opening.session, `${isServer(opening.server) ? TERMINAL_MCP_WORDS[opening.server].label : `An MCP server named ${opening.server}`} isn't on for this terminal.${on ? ` It has: ${on}.` : ""}`);
      return;
    }
    if (sessions.size >= MOST_SESSIONS) {
      refuse(opening.session, `This terminal has ${MOST_SESSIONS} MCP sessions open already, which is as many as sluis takes. End one first.`);
      return;
    }
    serve(opening.server, mcpToolsOn(options.mcp, opening.server).map((tool) => tool.name), cluster.mcpSession(pod, opening.session));
  };

  /** One session: its lines to the server, one at a time or several at once, and each answer back as it comes. */
  const serve = (server: TerminalMcpServer, tools: readonly string[], stream: ContainerStream) => {
    sessions.add(stream);
    // One decoder for the session: a character whose bytes come in two pieces is read whole.
    const decoder = new StringDecoder("utf8");
    let rest = "";
    let underWay = 0;
    let version: string | undefined;
    let writing = Promise.resolve();
    /** The program's side ended: once every answer is written, sluis's side ends too, and the program's server with it. */
    let programDone = false;
    let ending = false;
    const send = (text: string) => {
      writing = writing.then(() => stream.write(text)).catch(() => undefined);
    };
    const endWhenAnswered = () => {
      if (!programDone || underWay > 0 || ending) return;
      ending = true;
      void writing.then(() => stream.endInput());
    };

    const pass = async (line: string) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        send(errorLine(null, -32700, "That line isn't JSON. Each message is one line of JSON."));
        return;
      }
      const ask = typeof message === "object" && message !== null && !Array.isArray(message) ? (message as { id?: unknown; method?: unknown }) : undefined;
      const id = ask && "id" in ask && typeof ask.method === "string" ? ask.id : undefined;
      let answered: { status: number; body: string };
      try {
        answered = await options.answer({ server, tools, message: line, terminal: options.terminal, ...(version ? { protocolVersion: version } : {}) });
      } catch {
        if (id !== undefined) send(errorLine(id, -32603, `${TERMINAL_MCP_WORDS[server].label} doesn't answer right now. Try again in a moment.`));
        return;
      }
      if (answered.status === 202 || answered.body.trim() === "") return;
      let reply: unknown;
      try {
        reply = JSON.parse(answered.body);
      } catch {
        if (id !== undefined) send(errorLine(id, -32603, `${TERMINAL_MCP_WORDS[server].label} answered ${answered.status} without a message.`));
        return;
      }
      if (answered.status >= 400 && id !== undefined && !(typeof reply === "object" && reply !== null && "jsonrpc" in reply)) {
        const said = typeof reply === "object" && reply !== null && "error" in reply && typeof reply.error === "string" ? reply.error : `It answered ${answered.status}.`;
        send(errorLine(id, -32603, said));
        return;
      }
      // The version the session agreed on goes with each request after its start, as the protocol asks.
      if (ask?.method === "initialize" && typeof reply === "object" && reply !== null && "result" in reply) {
        const agreed = (reply as { result?: { protocolVersion?: unknown } }).result?.protocolVersion;
        if (typeof agreed === "string" && agreed.length <= 40) version = agreed;
      }
      send(`${JSON.stringify(reply)}\n`);
    };

    stream.onOutput((channel, data) => {
      if (channel !== 1) return;
      rest += decoder.write(data);
      if (rest.length > LONGEST_LINE) {
        send(errorLine(null, -32600, `A message was longer than the ${LONGEST_LINE / 1024 / 1024} MB sluis takes, so this session ended.`));
        void writing.then(() => stream.close());
        return;
      }
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim() === "") continue;
        // The session's own line after the program's last: once every answer is written, sluis's side ends.
        if (line === SESSION_END) {
          programDone = true;
          endWhenAnswered();
          continue;
        }
        underWay += 1;
        if (underWay >= MOST_UNDER_WAY) stream.pause();
        void pass(line).finally(() => {
          underWay -= 1;
          if (underWay < MOST_UNDER_WAY) stream.resume();
          endWhenAnswered();
        });
      }
    });
    void stream.closed.then(() => sessions.delete(stream));
  };

  const hold: McpHold = cluster.holdMcp(pod, take);
  return {
    ready: hold.ready,
    ended: hold.ended,
    stop: () => {
      stopped = true;
      hold.stop();
      for (const stream of sessions) stream.close();
      sessions.clear();
    },
  };
}

/**
 * sluis's MCP server for a terminal's program, as the agent's endpoint answers it: each message
 * a POST to `/agent/mcp` at the agent's address, with the agent's token, which opens only what
 * reads and drafts. The desktop app and the browser tests' api give it the agent they started.
 */
export function agentMcp(agent: { url: () => string | undefined; headers: Record<string, string> }): McpAnswer {
  return async ({ tools, message, protocolVersion, terminal }) => {
    const base = agent.url();
    if (!base) throw new Error("The agent is still starting.");
    const response = await fetch(`${base}/agent/mcp`, {
      method: "POST",
      // The name in a header is percent-encoded: a header carries no more than Latin-1.
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...agent.headers, [MCP_TERMINAL_HEADER]: encodeURIComponent(terminal), [MCP_TOOLS_HEADER]: tools.join(","), ...(protocolVersion ? { "mcp-protocol-version": protocolVersion } : {}) },
      body: message,
      signal: AbortSignal.timeout(300_000),
    });
    return { status: response.status, body: await response.text() };
  };
}
