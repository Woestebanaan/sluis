/**
 * A passage to a server at an address (passage.ts), against one made here with the SDK's own
 * server: a session the server keeps, answers that come as events, and the program's messages
 * carried as they are. Never a real server, and no real key.
 */
import { createServer, type IncomingHttpHeaders, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openPassage, type Passage } from "./index";

let http: HttpServer;
let url: string;
const seen: { method?: string; headers: IncomingHttpHeaders }[] = [];
const passages: Passage[] = [];

beforeEach(async () => {
  seen.length = 0;
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  http = createServer(async (request, response) => {
    seen.push({ method: request.method, headers: request.headers });
    if (request.headers.authorization !== "Bearer made-up-key") {
      response.writeHead(401).end("No key.");
      return;
    }
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const id = request.headers["mcp-session-id"];
    let transport = typeof id === "string" ? sessions.get(id) : undefined;
    if (!transport) {
      // A server that keeps a session and answers as a stream of events: the SDK's server as it comes.
      const made = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: (session) => void sessions.set(session, made) });
      const server = new Server({ name: "kept", version: "0.1.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: ["search", "fetch"].map((name) => ({ name, inputSchema: { type: "object" as const } })) }));
      server.setRequestHandler(CallToolRequestSchema, (call) => ({ content: [{ type: "text", text: `${call.params.name} ${JSON.stringify(call.params.arguments)}` }] }));
      await server.connect(made);
      transport = made;
    }
    await transport.handleRequest(request, response, body === "" ? undefined : JSON.parse(body));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});

afterEach(async () => {
  for (const passage of passages.splice(0)) await passage.close();
  http.closeAllConnections();
  await new Promise((resolve) => http.close(resolve));
});

/** Opens a passage, and what came back of it, by id. */
function opened(headers: Record<string, string> = { Authorization: "Bearer made-up-key" }) {
  const passage = openPassage(url, headers);
  passages.push(passage);
  const answers = new Map<unknown, Record<string, unknown>>();
  const waiting = new Map<unknown, () => void>();
  passage.onMessage((message) => {
    const id = "id" in message ? message.id : undefined;
    answers.set(id, message);
    waiting.get(id)?.();
  });
  const answerTo = (id: number | string) => (answers.has(id) ? Promise.resolve(answers.get(id)!) : new Promise<Record<string, unknown>>((resolve) => waiting.set(id, () => resolve(answers.get(id)!))));
  return { passage, answerTo };
}

const INITIALIZE: JSONRPCMessage = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "a-harness", version: "1" } } };

describe("a passage to a server at an address", () => {
  it("carries a program's messages and the server's answers, in the session the server keeps, with the version agreed on", async () => {
    const { passage, answerTo } = opened();
    await passage.send(INITIALIZE);
    expect(await answerTo(1)).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", serverInfo: { name: "kept" } } });
    await passage.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    await passage.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(await answerTo(2)).toMatchObject({ result: { tools: [{ name: "search" }, { name: "fetch" }] } });
    await passage.send({ jsonrpc: "2.0", id: "three", method: "tools/call", params: { name: "search", arguments: { q: "checkout" } } });
    expect(await answerTo("three")).toMatchObject({ result: { content: [{ type: "text", text: 'search {"q":"checkout"}' }] } });

    // Every request after the start names the session and the version, as the protocol asks; each with its key.
    const posts = seen.filter((request) => request.method === "POST");
    expect(posts.length).toBe(4);
    expect(posts.slice(1).every((request) => typeof request.headers["mcp-session-id"] === "string" && request.headers["mcp-protocol-version"] === "2025-06-18")).toBe(true);
    expect(seen.every((request) => request.headers.authorization === "Bearer made-up-key")).toBe(true);

    // Its end tells the server, which forgets the session.
    await passage.close();
    expect(seen.some((request) => request.method === "DELETE")).toBe(true);
  });

  it("says in a line when the server can't be reached or refuses, and nothing more", async () => {
    const { passage } = opened({});
    await expect(passage.send(INITIALIZE)).rejects.toThrow("It answered 401: No key.");
    const nowhere = openPassage("http://127.0.0.1:9/mcp", {});
    passages.push(nowhere);
    await expect(nowhere.send(INITIALIZE)).rejects.toThrow(/^It couldn't be reached/);
  });
});
