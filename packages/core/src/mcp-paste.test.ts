import { describe, expect, it } from "vitest";
import { pastedConfigOf, pastedLine, readPastedMcpServers, type PastedMcpServer } from "./mcp-paste";
import { mcpToolProblem } from "./mcp-servers";

const read = (text: string, existing?: Parameters<typeof readPastedMcpServers>[1]): PastedMcpServer[] => {
  const pasted = readPastedMcpServers(text, existing);
  if ("problem" in pasted) throw new Error(pasted.problem);
  return pasted.servers;
};

describe("a pasted config", () => {
  it("is read as Claude's, Cursor's and VS Code's clients write it, with comments and a comma left at the end", () => {
    const claude = read('{ "mcpServers": { "playwright": { "command": "npx", "args": ["@playwright/mcp@0.0.87"] } } }');
    expect(claude).toEqual([{ name: "playwright", line: { command: "npx", args: ["@playwright/mcp@0.0.87"] }, values: [], leftOut: [], warnings: [], problems: [] }]);
    const vscode = read(`{
      // VS Code's mcp.json
      "servers": {
        "searxng": { "type": "http", "url": "http://localhost:8080/mcp", }, /* the second */
      },
    }`);
    expect(vscode.map((server) => [server.name, server.line])).toEqual([["searxng", { type: "http", url: "http://localhost:8080/mcp" }]]);
    expect(read('{ "mcp": { "servers": { "a": { "command": "a" } } } }').map((server) => server.name)).toEqual(["a"]);
    expect(read('{ "a": { "command": "a" }, "b": { "url": "https://b.example/mcp" } }').map((server) => server.name)).toEqual(["a", "b"]);
    // A // in a string isn't a comment.
    expect(read('{ "mcpServers": { "s": { "url": "https://s.example/mcp" } } }')[0]!.line.url).toBe("https://s.example/mcp");
  });

  it("says what's wrong with one that can't be read", () => {
    expect(readPastedMcpServers("")).toEqual({ problem: "Paste a config, or write one." });
    expect(readPastedMcpServers("{ mcpServers: ")).toEqual({ problem: expect.stringContaining("isn't JSON") });
    expect(readPastedMcpServers('{ "command": "npx", "args": ["x"] }')).toEqual({ problem: expect.stringContaining("one server without its name") });
    expect(readPastedMcpServers('{ "theme": "dark" }')).toEqual({ problem: expect.stringContaining("There's no server in it") });
    expect(readPastedMcpServers("[1]")).toEqual({ problem: expect.stringContaining("as an object") });
  });

  it("proposes every value of env and headers as a secret, except one that names a secret already or is empty", () => {
    // Made up: no test holds a key.
    const [brave, github] = read(
      JSON.stringify({
        mcpServers: {
          brave: { command: "npx", args: ["-y", "@brave/brave-search-mcp-server@2.2.0"], env: { BRAVE_API_KEY: "made-up-brave-key" } },
          github: { url: "https://api.example.com/mcp", headers: { Authorization: "Bearer made-up", "X-Toolsets": "issues", "X-Empty": "", "X-Named": "${secret:gh}" } },
        },
      }),
      { secrets: ["brave"] },
    );
    expect(brave!.values).toEqual([{ part: "env", key: "BRAVE_API_KEY", value: "made-up-brave-key", secret: "brave-2" }]);
    expect(github!.values).toEqual([
      { part: "headers", key: "Authorization", value: "Bearer made-up", secret: "github.authorization" },
      { part: "headers", key: "X-Toolsets", value: "issues", secret: "github.x-toolsets" },
      { part: "headers", key: "X-Empty", value: "" },
      { part: "headers", key: "X-Named", value: "${secret:gh}" },
    ]);
  });

  it("writes the line with each value I keep as a secret named in its place, and the secrets to save", () => {
    const [github] = read(JSON.stringify({ mcpServers: { github: { url: "https://api.example.com/mcp", headers: { Authorization: "Bearer made-up", "X-Toolsets": "issues" } } } }));
    expect(pastedLine(github!, { "headers.X-Toolsets": "plain", "headers.Authorization": { secret: "github" } })).toEqual({
      line: { url: "https://api.example.com/mcp", headers: { Authorization: "${secret:github}", "X-Toolsets": "issues" } },
      secrets: [{ name: "github", value: "Bearer made-up" }],
      problems: [],
    });
    // What it was pasted with is untouched.
    expect(github!.line.headers).toEqual({ Authorization: "Bearer made-up", "X-Toolsets": "issues" });
    // A key marked as plain is refused, as settings.jsonc refuses it.
    expect(pastedLine(github!, { "headers.Authorization": "plain" }).problems).toEqual([expect.stringContaining("Authorization looks like it holds a key")]);
    expect(pastedLine(github!, { "headers.Authorization": { secret: "no spaces" } }).problems).toEqual([expect.stringContaining("Authorization: A secret's name is")]);
  });

  it("leaves out what sluis doesn't take, and says why", () => {
    const [server] = read(JSON.stringify({ mcpServers: { s: { command: "s", cwd: "/tmp", disabled: false, timeout: 30, autoApprove: ["x"], alwaysAllow: ["y"], transportType: "stdio", type: "local" } } }));
    expect(server!.line).toEqual({ command: "s" });
    expect(server!.leftOut).toEqual([
      expect.stringContaining("cwd is left out"),
      expect.stringContaining("disabled is left out"),
      expect.stringContaining("timeout is left out"),
      "autoApprove is left out: sluis switches on no tool by itself. Tick the ones you want once it's added.",
      "alwaysAllow is left out: sluis switches on no tool by itself. Tick the ones you want once it's added.",
      "transportType is left out: sluis doesn't take it of a server.",
      expect.stringContaining("type local is left out"),
    ]);
    // An older client's serverUrl is an address; SSE is kept, for the line's check to refuse with its reason.
    const [old] = read(JSON.stringify({ mcpServers: { old: { serverUrl: "https://old.example/sse", type: "sse" } } }));
    expect(old!.line).toEqual({ url: "https://old.example/sse", type: "sse" });
    expect(pastedLine(old!, {}).problems).toEqual([expect.stringContaining("older SSE")]);
  });

  it("warns of @latest and of what looks like a key in the arguments, which sluis can't move by itself", () => {
    const [latest] = read(JSON.stringify({ mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp@latest"] } } }));
    expect(latest!.warnings).toEqual([expect.stringContaining("@latest is a new program")]);
    for (const args of [["server", "--api-key=made-up"], ["server", "--token", "made-up"]]) {
      const [server] = read(JSON.stringify({ mcpServers: { s: { command: "s", args } } }));
      expect(server!.warnings).toEqual([expect.stringContaining("which looks like a key")]);
    }
    const [fine] = read(JSON.stringify({ mcpServers: { s: { command: "s", args: ["--token-file", "--headless", "--key-file=/x"] } } }));
    expect(fine!.warnings).toEqual([]);
  });

  it("refuses a name that isn't one, or that a server has already", () => {
    const servers = read(JSON.stringify({ mcpServers: { sluis: { command: "a" }, "two words": { command: "b" }, Playwright: { command: "c" }, d: "e" } }), { names: ["playwright"] });
    expect(servers.map((server) => server.problems)).toEqual([
      ["sluis is the name of sluis's own MCP server. Give this one another."],
      [expect.stringContaining("isn't a server's name")],
      ["There's a server called Playwright already. Give this one another name, or remove that one first."],
      ["d isn't a server: give it a command or a url."],
    ]);
    expect(pastedLine(servers[0]!, {}).problems).toEqual(["sluis is the name of sluis's own MCP server. Give this one another."]);
  });

  it("is shown again for a change, as a config", () => {
    expect(JSON.parse(pastedConfigOf("playwright", { command: "npx", args: ["@playwright/mcp@0.0.87"] }))).toEqual({ mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp@0.0.87"] } } });
  });
});

describe("a tool that can't be switched on", () => {
  it("has a name the model doesn't take, one of sluis's own, or an input that isn't an object", () => {
    const object = { type: "object", properties: {} };
    expect(mcpToolProblem("playwright", { name: "browser_navigate", inputSchema: object })).toBeUndefined();
    expect(mcpToolProblem("search", { name: "web.search", inputSchema: object })).toContain("has characters a model doesn't take");
    expect(mcpToolProblem("a-very-long-server-name-indeed", { name: "and_a_very_long_tool_name_that_goes_on_and_on", inputSchema: object })).toContain("longer than the 64 characters");
    expect(mcpToolProblem("propose", { name: "changes", inputSchema: object })).toBe("propose_changes is the name of one of sluis's own tools. Give the server another name.");
    expect(mcpToolProblem("s", { name: "t", inputSchema: { type: "string" } })).toBe("Its input isn't an object, which is what a model's tool call sends.");
  });
});
