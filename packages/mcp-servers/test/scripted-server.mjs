/**
 * A scripted MCP server over stdio, for packages/mcp-servers' tests (PLAN.md M32): never a real
 * one. Its tools do what a test needs of a server: answer, take long, end the process, show what
 * it was started with, write to its error output, and change its list. SCRIPT_FAIL_START makes it
 * end before it answers, as a server that can't start does. SCRIPT_PREFIX goes before each
 * tool's name, so two servers' tools can have one name for the model. SCRIPT_ECHO_FAILS makes echo
 * say back what it was sent as an answer that it failed, as Playwright MCP's tools say theirs.
 */
import { setTimeout } from "node:timers";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

if (process.env.SCRIPT_FAIL_START) {
  process.stderr.write(`can't start: ${process.env.SCRIPT_FAIL_START}\nsecond line\n`);
  process.exit(3);
}
process.stderr.write(`started with key ${process.env.SCRIPT_KEY ?? "(none)"}\n`);

const object = (properties = {}) => ({ type: "object", properties });
const tools = [
  { name: "echo", description: "Says back what it was sent", inputSchema: object({ text: { type: "string" } }), annotations: { readOnlyHint: true } },
  { name: "slow", title: "Slow one", description: "Answers after a while", inputSchema: object({ ms: { type: "number" } }) },
  { name: "crash", description: "Ends the server", inputSchema: object(), annotations: { destructiveHint: true } },
  { name: "started_with", description: "What the server was started with", inputSchema: object({ variable: { type: "string" } }) },
  { name: "change", description: "Adds a tool, and says the list changed", inputSchema: object() },
];

const server = new Server({ name: "scripted", version: "1.2.3" }, { capabilities: { tools: { listChanged: true } }, instructions: "Use echo first." });
const prefix = process.env.SCRIPT_PREFIX ?? "";
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.map((tool) => ({ ...tool, name: `${prefix}${tool.name}` })) }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const input = request.params.arguments ?? {};
  const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });
  switch (request.params.name.startsWith(prefix) ? request.params.name.slice(prefix.length) : request.params.name) {
    case "echo":
      return process.env.SCRIPT_ECHO_FAILS ? { ...text(String(input.text ?? "")), isError: true } : text(String(input.text ?? ""));
    case "slow":
      await new Promise((resolve) => setTimeout(resolve, Number(input.ms ?? 1000)));
      return text("done");
    case "crash":
      process.stderr.write("crashing on purpose\n");
      setTimeout(() => process.exit(7), 10);
      return text("bye");
    case "started_with":
      return text({ cwd: process.cwd(), names: Object.keys(process.env).sort(), value: process.env[String(input.variable ?? "")] ?? null });
    case "change":
      tools.push({ name: `added_${tools.length}`, description: "A tool added later", inputSchema: object() });
      await server.sendToolListChanged();
      return text("changed");
    default:
      return { content: [{ type: "text", text: `No tool ${request.params.name}.` }], isError: true };
  }
});
await server.connect(new StdioServerTransport());
