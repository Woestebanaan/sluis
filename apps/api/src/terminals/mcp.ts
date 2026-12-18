/**
 * sluis's side of the MCP servers it passes through to a terminal (PLAN.md M31, "sluis's MCP
 * server in a terminal"; M32, "In a terminal"). While sluis holds a running terminal whose
 * servers are on, it holds the container's side too (packages/clusters' mcp.ts): each session a
 * program opens there is taken here, checked, and its messages are passed on as they come.
 *
 * - **sluis's own** is the `answer` it's given: in the desktop app the agent's MCP endpoint,
 *   which reads work items and drafts and never applies (CLAUDE.md, rule 3). Each message goes
 *   with the tools that are on for it, one HTTP request each, which the endpoint offers alone.
 * - **A server I added** (`passThrough`) is reached by sluis, never by the container: one at an
 *   address through a passage the api's MCP part opens, its key staying with sluis, and one
 *   that has a command started in the container by sluis, as an exec of its own, with its
 *   secrets in its own environment (CLAUDE.md, rule 9). Either way the tools I didn't tick are
 *   left out both ways: out of each list of its tools the program gets, and a call of one is
 *   answered that it isn't on, without reaching the server.
 *
 * A session is taken only with the token sluis put into the terminal's Secret, for a server
 * that's on for that terminal. Nothing here keeps or logs what a session says.
 */
import { timingSafeEqual } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { SESSION_END, type ContainerStream, type McpCommand, type McpHold, type McpOpening, type TerminalCluster } from "@planner/clusters";
import { isSluisServer, MCP_TERMINAL_HEADER, MCP_TOOLS_HEADER, mcpServersOn, mcpToolNamesOn, TERMINAL_MCP_WORDS, type TerminalMcp, type TerminalMcpServer } from "@planner/core";

/** One message to a server's endpoint, as its HTTP answer: status and body. The tools it may reach, the protocol's version once a session agreed on one, and the terminal's name, which its drafts say. */
export type McpAnswer = (ask: { server: TerminalMcpServer; tools: readonly string[]; message: string; protocolVersion?: string; terminal: string }) => Promise<{ status: number; body: string }>;

/** A JSON-RPC message, as a line of a session carries it. */
type Message = Record<string, unknown>;

/** One session's way to a server at an address: the api's MCP part holds it (packages/mcp-servers' passage.ts). */
export interface McpPassage {
  send(message: Message): Promise<void>;
  onMessage(listener: (message: Message) => void): void;
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

/** How a session reaches a server I added: through a passage sluis opened, or by its command, which sluis starts in the container. */
type McpWay = { how: "address"; passage: McpPassage } | { how: "command"; command: McpCommand; hide: ReadonlyMap<string, string> };

/** Opens the way to a server I added for one session, its secrets filled in. Throws with words the program is shown. */
export type McpOpen = (server: string) => Promise<McpWay>;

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

/** A server as the program is told of it: sluis's own by its words, one I added by its name. */
const labelOf = (server: string) => (isSluisServer(server) ? TERMINAL_MCP_WORDS[server].label : server);

/** How many of a server's last lines of errors are kept, to say why it ended. */
const ERROR_LINES = 20;

/** A JSON-RPC error for a message that had an id. */
const errorLine = (id: unknown, code: number, message: string) => `${JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } })}\n`;

/** Holds a terminal's MCP servers until stopped: takes each session, or says why not. */
export function relayMcp(cluster: TerminalCluster, pod: string, options: { mcp: TerminalMcp; token: string; answer?: McpAnswer; open?: McpOpen; terminal: string }): McpRelay {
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
    if (!servers.includes(opening.server)) {
      const on = servers.map(labelOf).join(", ");
      refuse(opening.session, `${isSluisServer(opening.server) ? labelOf(opening.server) : `An MCP server named ${opening.server}`} isn't on for this terminal.${on ? ` It has: ${on}.` : ""}`);
      return;
    }
    if (sessions.size >= MOST_SESSIONS) {
      refuse(opening.session, `This terminal has ${MOST_SESSIONS} MCP sessions open already, which is as many as sluis takes. End one first.`);
      return;
    }
    const tools = mcpToolNamesOn(options.mcp, opening.server);
    if (isSluisServer(opening.server)) {
      if (!options.answer) {
        refuse(opening.session, `${labelOf(opening.server)} isn't running here, since sluis's agent is off.`);
        return;
      }
      serve(opening.server, tools, cluster.mcpSession(pod, opening.session), options.answer);
      return;
    }
    if (!options.open) {
      refuse(opening.session, `sluis can't reach ${opening.server} from here.`);
      return;
    }
    passThrough(opening.server, tools, cluster.mcpSession(pod, opening.session), options.open);
  };

  /**
   * A program's side of a session, a line at a time: each line handed on, with how many are
   * under way so a session that sends too much waits, and the program's end once every answer
   * is written. Ends the session on a line longer than sluis takes.
   */
  const programSide = (stream: ContainerStream, onLine: (line: string) => Promise<void>, onDone: () => void | Promise<void>) => {
    // One decoder for the session: a character whose bytes come in two pieces is read whole.
    const decoder = new StringDecoder("utf8");
    let rest = "";
    let underWay = 0;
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
      void Promise.resolve(onDone())
        .then(() => writing)
        .then(() => stream.endInput());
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
        void onLine(line).finally(() => {
          underWay -= 1;
          if (underWay < MOST_UNDER_WAY) stream.resume();
          endWhenAnswered();
        });
      }
    });
    return {
      send,
      /** Writes what's left to write, and ends the session. */
      end: () => void writing.then(() => stream.endInput()),
    };
  };

  /**
   * A session of a server I added: the way to it opened, then each message passed between the
   * two as it comes, with the tools I didn't tick left out both ways. A request of the server's
   * own, and the program's answer to it, pass as they are. Messages that come before the way is
   * open wait for it, in their order.
   */
  const passThrough = (server: string, tools: readonly string[], stream: ContainerStream, open: McpOpen) => {
    sessions.add(stream);
    const on = new Set(tools);
    /** The program's requests the server hasn't answered, by id: whether each asked for the tools. */
    const asked = new Map<string, { listing: boolean }>();
    const keyOf = (id: unknown) => JSON.stringify(id);
    /** Once it's open: how a message reaches the server, and how the way is closed. */
    let way: { send: (message: Message) => Promise<void>; close: () => void } | undefined;
    /** Why the way is over, once it is: each request after that is told so. */
    let gone: string | undefined;
    let answeredAll: () => void = () => undefined;

    /** The server's message to the program: an answer to a listing with only the tools I ticked. */
    const fromServer = (message: Message) => {
      if ("id" in message && !("method" in message)) {
        const request = asked.get(keyOf(message.id));
        asked.delete(keyOf(message.id));
        const result = message.result as { tools?: unknown } | undefined;
        if (request?.listing && result && Array.isArray(result.tools)) {
          message = { ...message, result: { ...result, tools: result.tools.filter((tool: { name?: unknown }) => typeof tool?.name === "string" && on.has(tool.name)) } };
        }
      }
      side.send(`${JSON.stringify(message)}\n`);
      if (asked.size === 0) answeredAll();
    };

    /** The way ended or failed: each request still waiting is told why, and the session ends. */
    const ended = (why: string) => {
      if (gone !== undefined) return;
      gone = why;
      for (const key of asked.keys()) side.send(errorLine(JSON.parse(key) as unknown, -32603, why));
      asked.clear();
      answeredAll();
      side.end();
    };

    const opening: Promise<void> = open(server).then(
      (opened) => {
        if (stopped || gone !== undefined) {
          if (opened.how === "address") void opened.passage.close();
          return;
        }
        if (opened.how === "address") {
          opened.passage.onMessage(fromServer);
          way = { send: (message) => opened.passage.send(message), close: () => void opened.passage.close() };
          void opened.passage.closed.then(() => ended(`${server} ended its session.`));
          return;
        }
        startInContainer(opened.command, opened.hide);
      },
      (error: unknown) => ended(`${server} couldn't be reached: ${error instanceof Error ? error.message : "sluis couldn't open it."}`),
    );

    /** A server that has a command: started in the container, its output read a message a line, its last errors kept to say why it ended. */
    const startInContainer = (command: McpCommand, hide: ReadonlyMap<string, string>) => {
      let started: ContainerStream;
      try {
        started = cluster.mcpServe(pod, command);
      } catch (error) {
        ended(`${server} couldn't start in this container: ${error instanceof Error ? error.message : "sluis couldn't start it."}`);
        return;
      }
      // What it says on its errors may hold a secret's value: put back as its name, as the agents' servers' are (CLAUDE.md, rule 7).
      const hidden = (text: string) => [...hide].reduce((said, [value, name]) => (value ? said.replaceAll(value, `\${secret:${name}}`) : said), text);
      const errors: string[] = [];
      const decoder = new StringDecoder("utf8");
      const errorDecoder = new StringDecoder("utf8");
      let rest = "";
      let errorRest = "";
      started.onOutput((channel, data) => {
        if (channel === 2) {
          const lines = (errorRest + errorDecoder.write(data)).split("\n");
          errorRest = (lines.pop() ?? "").slice(-2000);
          for (const line of lines) if (line.trim()) errors.push(hidden(line.trim().slice(0, 500)));
          errors.splice(0, Math.max(0, errors.length - ERROR_LINES));
          return;
        }
        rest += decoder.write(data);
        if (rest.length > LONGEST_LINE) {
          rest = "";
          errors.push(`It sent a message longer than the ${LONGEST_LINE / 1024 / 1024} MB sluis takes.`);
          started.close();
          return;
        }
        const lines = rest.split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim() === "") continue;
          let message: unknown;
          try {
            message = JSON.parse(line);
          } catch {
            // Something else on its output: not a message, and not the program's to read.
            continue;
          }
          for (const one of Array.isArray(message) ? message : [message]) if (typeof one === "object" && one !== null && !Array.isArray(one)) fromServer(one as Message);
        }
      });
      way = {
        send: (message) => started.write(`${JSON.stringify(message)}\n`),
        close: () => {
          started.endInput();
          // A server that doesn't end when its input does is ended a little later.
          setTimeout(() => started.close(), 5_000).unref();
        },
      };
      void started.opened.catch(() => undefined);
      void started.closed.then((end) => {
        const last = errors.at(-1) ?? (errorRest.trim() ? hidden(errorRest.trim().slice(0, 500)) : undefined);
        const lacks = end.code === 127 || end.code === 126;
        ended(lacks ? `${server} couldn't start in this container${last ? `: ${last}` : ": its image lacks its command."}` : `${server} ended${end.code ? ` with code ${end.code}` : ""}${last ? `: ${last}` : "."}`);
      });
    };

    const side = programSide(
      stream,
      async (line) => {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          side.send(errorLine(null, -32700, "That line isn't JSON. Each message is one line of JSON."));
          return;
        }
        if (typeof message !== "object" || message === null || Array.isArray(message)) {
          side.send(errorLine(null, -32600, "sluis passes one message at a time: a batch isn't taken."));
          return;
        }
        const ask = message as Message;
        const isRequest = typeof ask.method === "string" && "id" in ask;
        if (isRequest && ask.method === "tools/call") {
          const name = (ask.params as { name?: unknown } | undefined)?.name;
          if (typeof name !== "string" || !on.has(name)) {
            side.send(errorLine(ask.id, -32602, `${server}'s ${typeof name === "string" ? name : "tool"} isn't switched on for this terminal. Its tools that are on: ${tools.join(", ")}.`));
            return;
          }
        }
        await opening;
        if (gone !== undefined || !way) {
          if (isRequest) side.send(errorLine(ask.id, -32603, gone ?? `${server} isn't open.`));
          return;
        }
        if (isRequest) asked.set(keyOf(ask.id), { listing: ask.method === "tools/list" });
        try {
          await way.send(ask);
        } catch (error) {
          if (!isRequest) return;
          asked.delete(keyOf(ask.id));
          side.send(errorLine(ask.id, -32603, `${server}: ${error instanceof Error ? error.message : "it didn't take the message."}`));
        }
      },
      // The program's end: once the server answered what it asked, or after a while, the way closes.
      async () => {
        if (asked.size > 0) {
          await new Promise<void>((resolve) => {
            answeredAll = resolve;
            setTimeout(resolve, 30_000).unref();
          });
        }
        way?.close();
      },
    );

    void stream.closed.then(() => {
      sessions.delete(stream);
      if (gone === undefined) {
        gone = "The session ended.";
        way?.close();
      }
    });
  };


  /** A session of sluis's own: its lines to the server, one at a time or several at once, and each answer back as it comes. */
  const serve = (server: TerminalMcpServer, tools: readonly string[], stream: ContainerStream, answer: McpAnswer) => {
    sessions.add(stream);
    let version: string | undefined;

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
        answered = await answer({ server, tools, message: line, terminal: options.terminal, ...(version ? { protocolVersion: version } : {}) });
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

    const { send } = programSide(stream, pass, () => undefined);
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
