/**
 * Settings › AI › MCP servers' routes (PLAN.md M32), on the public port alone: the internal port has
 * none of them, so the agent can't add a server, look at one or switch a tool on (CLAUDE.md, hard
 * rule 3). What each does is in servers.ts.
 *
 * GET /api/mcp-servers lists the servers, each with how it is now and its tools, and the calls
 * the agents made. POST /api/mcp-servers adds servers from a pasted config, with the values to
 * keep secret; PUT /api/mcp-servers/:name changes one's line; DELETE /api/mcp-servers/:name
 * removes one and empties its folder. POST /api/mcp-servers/:name/look starts one and lists its
 * tools: a look is my click. PUT /api/mcp-servers/:name/tools switches its tools for the agents.
 * DELETE /api/mcp-servers/:name/folder stops one and empties its folder. POST
 * /api/mcp-servers/:name/try makes one call of a tool I chose (Try it), and answers with what it
 * said and the list.
 *
 * A secret's value comes in with Add and is never sent back: the answers name secrets, as
 * settings.jsonc does (hard rule 7).
 */
import { mcpToolsSwitchSchema } from "@planner/core";
import type { Context, Hono } from "hono";
import { McpServersError, type McpServers } from "./servers";

/**
 * A change of the settings is announced to every open window by what follows the settings
 * (settings-follow.ts), as any change of settings.jsonc is.
 */
export function registerMcpServerRoutes(app: Hono, servers: McpServers): void {
  /** Runs what was asked, and answers with the list. */
  const answer = async (c: Context, work: () => Promise<unknown>): Promise<Response> => {
    try {
      return c.json(await work());
    } catch (error) {
      if (error instanceof McpServersError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };

  const body = async (c: Context): Promise<{ value: unknown } | { response: Response }> => {
    try {
      return { value: await c.req.json() };
    } catch {
      return { response: c.json({ error: "That isn't valid JSON." }, 400) };
    }
  };

  app.get("/api/mcp-servers", async (c) => c.json(await servers.view()));

  app.post("/api/mcp-servers", async (c) => {
    const sent = await body(c);
    if ("response" in sent) return sent.response;
    return answer(c, () => servers.add(sent.value));
  });

  app.put("/api/mcp-servers/:name", async (c) => {
    const sent = await body(c);
    if ("response" in sent) return sent.response;
    return answer(c, () => servers.change(c.req.param("name"), sent.value));
  });

  app.delete("/api/mcp-servers/:name", async (c) => answer(c, () => servers.remove(c.req.param("name"))));

  app.post("/api/mcp-servers/:name/look", async (c) => answer(c, () => servers.look(c.req.param("name"))));
  app.delete("/api/mcp-servers/:name/folder", async (c) => answer(c, () => servers.emptyFolder(c.req.param("name"))));

  app.post("/api/mcp-servers/:name/try", async (c) => {
    const sent = await body(c);
    if ("response" in sent) return sent.response;
    return answer(c, () => servers.tryTool(c.req.param("name"), sent.value));
  });

  app.put("/api/mcp-servers/:name/tools", async (c) => {
    const sent = await body(c);
    if ("response" in sent) return sent.response;
    const parsed = mcpToolsSwitchSchema.safeParse(sent.value);
    if (!parsed.success) return c.json({ error: "Send the tools that are on, as { \"tools\": [ … ] }." }, 400);
    return answer(c, () => servers.switchTools(c.req.param("name"), parsed.data.tools));
  });
}
