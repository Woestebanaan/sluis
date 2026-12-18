/**
 * The tools of the MCP servers I added that are on (PLAN.md M32), as the chat's and the fields'
 * agents get them: each as I saw it when I switched it on, under its server's name
 * (`playwright_browser_navigate`). A call goes to the api's internal port, which checks at each
 * call that the tool is still on, makes it, keeps a record of it, and answers with the result
 * framed as text from outside and cut to the length the call asks for: the agent's share of the
 * model's context (core's model-context.ts). Nothing here starts or reaches a server: the agent
 * can't (CLAUDE.md, hard rules 3 and 8; `.dependency-cruiser.cjs`).
 *
 * A tool of a server does what that server does, at once, with no draft: that's mine to answer
 * for, since I switched it on (hard rule 3). sluis switches none on.
 */
import type { AgentMcpCall, AgentMcpTool } from "@planner/core";
import { toolDefinition, type JSONSchema } from "@tanstack/ai";
import type { InternalApi } from "./internal-api";

/** Who makes the calls, for the hold on a server and for the record of each call. */
export interface McpCallsFor {
  /** One turn of the chat, or one press of a field's agent: it holds a server from its first call to its end. */
  holder: string;
  /** The chat's agent or a field's: an agent never makes a call as me. */
  by: AgentMcpCall["by"];
  threadId?: string;
  itemId?: string;
  field?: string;
}

/**
 * The tools, bound to the internal api and to who calls them. A problem is handed back in words,
 * as the other tools do. `resultChars` says, at each call, the most of its result the model reads;
 * without it the api's default holds.
 */
export function mcpServerTools(api: InternalApi, tools: readonly AgentMcpTool[], calls: McpCallsFor, options: { resultChars?: () => Promise<number> } = {}) {
  return tools.map((tool) =>
    toolDefinition({
      name: tool.name,
      // Where it's from, then what its server said of it when I switched it on.
      description: `A tool of ${tool.server}, an MCP server outside sluis. ${tool.description}`.trim(),
      inputSchema: tool.inputSchema as JSONSchema,
    }).server(async (input, context) => {
      const maxChars = options.resultChars ? await options.resultChars() : undefined;
      const answer = await api.mcpCall({ server: tool.server, tool: tool.tool, input: (input ?? {}) as Record<string, unknown>, ...calls, ...(maxChars ? { maxChars } : {}) }, context?.abortSignal);
      return "error" in answer ? answer : answer.text;
    }),
  );
}
