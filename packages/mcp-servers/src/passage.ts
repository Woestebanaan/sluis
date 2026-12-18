/**
 * A passage to a server I added at an address, for one session a program in a terminal opened
 * (PLAN.md M32, "In a terminal": "through sluis"). sluis passes the program's messages on as
 * they come and hands back each of the server's, over Streamable HTTP as the SDK's own client
 * speaks it: the session the server keeps, the protocol's version once the two agreed on one,
 * and an answer that comes as a stream of events. What the messages say is the caller's to
 * look at (apps/api's terminals/mcp.ts, which leaves out the tools I didn't tick); here they're
 * only carried.
 *
 * The address and its headers come with their secrets filled in, and go to the server alone
 * (CLAUDE.md, hard rule 7): the container never has them. Nothing here keeps or logs a message.
 */
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

/** A JSON-RPC message, as the program sent it or the server answered: carried, not read. */
type Message = Record<string, unknown>;

export interface Passage {
  /** Sends one message. Rejects with words a program can read when the server didn't take it. */
  send(message: Message): Promise<void>;
  /** Each message the server sends, an answer or its own request, as it comes. */
  onMessage(listener: (message: Message) => void): void;
  /** Resolves when the passage is over: closed, or ended by the server. */
  readonly closed: Promise<void>;
  /** Ends the server's session, as a client does at its end, and the passage. */
  close(): Promise<void>;
}

/** How long a message may take on its way, an answer that streams with it: as long as a call of the agents' may wait in all. */
const MESSAGE_MS = 300_000;

const idOf = (message: Message): string | number | undefined => (typeof message.id === "string" || typeof message.id === "number" ? message.id : undefined);

/** Opens a passage to the server at `url` with `headers`, secrets filled in. Nothing goes out before the first message. */
export function openPassage(url: string, headers: Readonly<Record<string, string>>): Passage {
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { ...headers } } });
  const listeners: ((message: Message) => void)[] = [];
  let over: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    over = resolve;
  });
  /** The id of the program's `initialize`: its answer says the version every later request names. */
  let starting: string | number | undefined;
  transport.onmessage = (message) => {
    if (starting !== undefined && "id" in message && message.id === starting && "result" in message) {
      const agreed = (message.result as { protocolVersion?: unknown }).protocolVersion;
      if (typeof agreed === "string" && agreed.length <= 40) transport.setProtocolVersion(agreed);
      starting = undefined;
    }
    for (const listener of listeners) listener(message as Message);
  };
  transport.onclose = () => over();
  // A stream the server didn't open, or one that broke, isn't the end of the passage: each send says its own failure.
  transport.onerror = () => undefined;
  const started = transport.start();
  started.catch(() => undefined);

  let closing = false;
  return {
    send: async (message) => {
      await started;
      if (message.method === "initialize") starting = idOf(message);
      try {
        await Promise.race([
          // Carried as the program wrote it: the server is the one to say what it makes of it.
          transport.send(message as JSONRPCMessage),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`It didn't take the message within ${MESSAGE_MS / 60_000} minutes.`)), MESSAGE_MS).unref()),
        ]);
      } catch (error) {
        // The SDK's words, less its own lead-in: what the server or the network said.
        const said = error instanceof Error ? error.message.split("\n")[0]!.replace(/^Streamable HTTP error: (Error POSTing to endpoint: )?/, "").slice(0, 300) : "";
        const code = typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : undefined;
        if (code !== undefined && code >= 400) throw new Error(`It answered ${code}${said ? `: ${said}` : "."}`, { cause: error });
        throw new Error(said ? `It couldn't be reached: ${said}` : "It couldn't be reached.", { cause: error });
      }
    },
    onMessage: (listener) => void listeners.push(listener),
    closed,
    close: async () => {
      if (closing) return closed;
      closing = true;
      // A server that keeps a session is told it's over; one that doesn't, or that's gone, needn't be.
      if (transport.sessionId) await transport.terminateSession().catch(() => undefined);
      await transport.close().catch(() => undefined);
      over();
      return closed;
    },
  };
}
