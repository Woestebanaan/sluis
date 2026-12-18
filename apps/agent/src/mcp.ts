/**
 * /agent/mcp: the agent's tools over MCP, Streamable HTTP (PLAN.md section 14). Stateless:
 * every request gets a fresh server, so nothing is kept between calls. show_view answers
 * with the view's URL instead of opening it, and how many items it shows. A request may name
 * the tools it can reach (`allowed`): the ones I didn't switch off in Settings › AI › MCP servers,
 * and for a terminal's only those ticked for it too (PLAN.md M31). The server then has those
 * alone, so another is as unknown to it as a tool it never had.
 *
 * Like every route of the agent it answers only what carries the agent's token (auth.ts).
 */
import { showViewInputSchema } from "@planner/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { inSpan, trace, type Tracer } from "@planner/telemetry";
import { z } from "zod";

interface ServerToolLike {
  name: string;
  description: string;
  inputSchema?: unknown;
  execute?: (input: never) => unknown;
}

export interface McpDeps {
  tracer?: Tracer;
  /** The server tools, fresh per request: each MCP call drafts into its own batch, which says where it came from. */
  tools: (request: Request) => readonly ServerToolLike[];
  /** The view's link, or what's wrong with its filters in words. */
  showView: (input: unknown) => Promise<{ opened: boolean; url: string; items?: number; note?: string } | { error: string }>;
  showViewDefinition: { name: string; description: string };
  /** The tools this request may reach, or every one. */
  allowed?: (request: Request) => ReadonlySet<string> | undefined | Promise<ReadonlySet<string> | undefined>;
}

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

export function createMcpHandler(deps: McpDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    const server = new McpServer({ name: "work-planner", version: "1.0.0" });
    const allowed = await deps.allowed?.(request);
    const reaches = (name: string) => !allowed || allowed.has(name);
    for (const tool of deps.tools(request)) {
      const execute = tool.execute;
      if (!execute || !reaches(tool.name)) continue;
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: tool.inputSchema as z.ZodObject },
        // A span per MCP tool call, like the chat's.
        async (input: unknown) => text(await inSpan(deps.tracer ?? trace.getTracer("planner-agent"), `tool ${tool.name}`, { "gen_ai.tool.name": tool.name, "mcp": true }, async () => execute(input as never))),
      );
    }
    if (reaches(deps.showViewDefinition.name))
      server.registerTool(deps.showViewDefinition.name, { description: `${deps.showViewDefinition.description} Over MCP it answers with the view's link.`, inputSchema: showViewInputSchema }, async (input) => {
        try {
          return text(await deps.showView(input));
        } catch (error) {
          return { ...text({ error: `That isn't a view this app can open: ${error instanceof Error ? error.message : String(error)}` }), isError: true };
        }
      });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      void server.close();
    }
  };
}
