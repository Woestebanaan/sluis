# External MCP servers: what a client has to do, what sluis has for it, and what was measured

How sluis could use MCP servers that aren't its own, such as a web search server or Playwright
MCP: what the protocol asks of a client, what the packages sluis already has can do, what three
servers looked like when sluis's own SDK talked to them, and where it meets the hard rules.
Asked on 2026-12-14, on the branch `MCP`: "I want sluis to be able to support external MCP
servers like search MCP servers and playwright mcp for example", and "can you study sluis and
how you can integrate this?". Read and tried that day, with `@modelcontextprotocol/sdk` 1.32.2
and `@tanstack/ai` 1.13.1.

**Built**: MCP servers I add are in sluis since 0.67.0 (`PLAN.md` M32). `packages/mcp-servers` starts and
calls them, and `docs/code-map.md` has the rest. What follows is the research before it, as it was
written: "What sluis has today" is what it had on 2026-12-14, and "In the built app on the Mac" is what
0.67.0 showed.

The section "After my answers" holds what changed the same day, once I'd read it: servers with
a command, which sluis starts, the fields' agents as well as the chat, and nothing asked before
a call. "What it means for sluis" and "Where it meets the rules" are the first proposal, kept
as it was written; what was measured stands.

## What sluis has today (2026-12-14, before M32)

- **sluis is an MCP server, and not yet a client.** `/agent/mcp` (`apps/agent/src/mcp.ts`)
  offers the agent's tools about work items to another program, stateless, over Streamable
  HTTP. Nothing in sluis calls a server of someone else's.
- **A terminal gets "the MCP servers sluis passes through"**, and the list was made to grow:
  `TERMINAL_MCP_SERVERS` in `packages/core/src/terminals.ts` is `["sluis"]`, "sluis's own for
  now". A program in the container starts `/sluis/mcp <server>`, which `/sluis/mcp.json`
  names; its lines travel over the connection sluis already holds to the container
  (`packages/clusters/src/mcp.ts`), and the api's relay (`apps/api/src/terminals/mcp.ts`)
  posts each one to an `answer` it was handed, which is the agent's `/agent/mcp`. New terminal
  has a tree of each server's tools with a tick on each (`mcp-tree.tsx`) and what the ticked
  ones take of the program's context.
- **The chat's tools are a fixed list** (`agentTools` in `packages/tools/src/tools.ts`), each
  calling the api's internal port. They go to the model with their own JSON Schemas
  (`withOwnToolSchemas` in `apps/agent/src/model.ts`), since the adapter's strict ones made
  the model fill in every field. A question gets six model calls, the last without tools; one
  call writes at most 4,096 tokens; the context is 64,000 tokens, and a request is about
  10,000 before anything new.
- **The agent's process holds no token** but its own for the internal port; it's handed the
  chat model's address and key at each answer (`GET /internal/settings/model`). The internal
  port holds the first of the data folder's two keys, which opens a secret saved for reading
  and never one saved for changing.

## What the protocol asks of a client

Sources: the specification of 2025-11-25, which is the newest the SDK in sluis speaks
(`LATEST_PROTOCOL_VERSION`), at
<https://modelcontextprotocol.io/specification/2025-11-25/basic/transports>,
<https://modelcontextprotocol.io/specification/2025-11-25/server/tools> and
<https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization>.

- **Two transports.** *stdio*: the client starts the server as a program of its own and talks
  over its input and output ("Clients SHOULD support stdio whenever possible"). *Streamable
  HTTP*: the server runs by itself at one address, such as `https://example.com/mcp`; each
  message is a POST, answered as JSON or as a stream of events; a server may keep a session,
  which the client then names in `MCP-Session-Id` on every request, and the client sends the
  version it agreed on in `MCP-Protocol-Version`. The older HTTP+SSE transport is deprecated;
  many servers still have it beside the new one.
- **A tool** is a name, a description, an `inputSchema` (JSON Schema), sometimes an
  `outputSchema`, and `annotations`: hints such as `readOnlyHint`, `destructiveHint` and
  `openWorldHint`. "Clients MUST consider tool annotations to be untrusted unless they come
  from trusted servers."
- **A result** is a list of parts (text, image, audio, a link to a resource, a resource
  itself), sometimes `structuredContent` as well, and `isError`, which a client should hand to
  the model so it can correct itself.
- **A server's list can change while it runs** (`notifications/tools/list_changed`).
- **A person stays in the loop.** "There SHOULD always be a human in the loop with the ability
  to deny tool invocations." A client should make clear which tools the model has, show when
  one is called, ask before a sensitive one, "show tool inputs to the user before calling the
  server, to avoid malicious or accidental data exfiltration", set a time limit on a call and
  log what was called.
- **Signing in is optional.** A server may ask for nothing, for a key in a header, or for the
  specification's own flow, which is OAuth 2.1 with a browser. A stdio server takes its
  credentials from its environment.
- A server can also offer resources and prompts, and ask the client for things: the model
  (sampling), the person (elicitation), the folders it may use (roots). A client says at the
  start which of those it can do, and one that says none is asked for none.

## The packages

- **`@modelcontextprotocol/sdk` 1.32.2** (MIT), which `apps/agent` already uses for
  `/agent/mcp`, has the client too: `Client`, with transports for Streamable HTTP, stdio and
  the old SSE (`dist/esm/client/`). 1.32.2 is that package's newest. The SDK's second
  generation is a set of packages of its own (`@modelcontextprotocol/client` 2.5.0,
  Apache-2.0), which sluis doesn't have.
- **TanStack AI's `chat()` takes MCP clients**: `chat({ mcp: { clients } })` is in the 1.13.1
  sluis has. The clients come from **`@tanstack/ai-mcp`** (MIT;
  <https://github.com/TanStack/ai/blob/main/docs/tools/mcp.md> and `mcp-advanced.md` beside
  it): `createMCPClient` with `http`, `sse` or stdio, a `toolFilter`, `needsApproval` per
  tool, a prefix per server, a time limit, OAuth. `chat()` lists the tools before the first
  model call and closes the client when the run ends. Its docs say of the hints what the
  specification says: "Do not use annotations as a security boundary."
- **What that package brings**: `@modelcontextprotocol/client` and `@modelcontextprotocol/server`
  2.x, beside the 1.32.2 sluis has, with `jose`, `jiti`, `cross-spawn` and a second
  `@opentelemetry/api` (`~1.9.0`; sluis has 1.10.0). Its 1.4.1 of 2026-12-11 asks for
  `@tanstack/ai ^1.14.0`, which npm doesn't have (1.13.1 is the newest); 1.4.0 of 2026-12-09
  takes `^1.13.0`.
- **`toolDefinition` takes a plain JSON Schema** as a tool's input (`SchemaInput` in
  `@tanstack/ai`), so a tool read from a server can be made into one of the chat's tools by
  hand, without that package.

## Three servers, asked by sluis's own SDK

A script in the session's scratchpad connected with the `Client` of the 1.32.2 in
`node_modules`, listed each server's tools, and wrote each tool as the chat model would get it
(`{ type: "function", function: { name, description, parameters } }`). Tokens are characters
over 3.5, as for the terminals' tree. The servers were installed in the scratchpad, not in the
repository.

| Server | Version, license | Tools | Characters | About, in tokens | Says it only reads |
|---|---|---|---|---|---|
| Playwright MCP (`@playwright/mcp`) | 0.0.87, Apache-2.0 | 25 | 19,867 | 5,700 | 7 of 25 |
| Brave Search (`@brave/brave-search-mcp-server`) | 2.2.0, MIT | 9 | 38,243 | 10,900 | all |
| SearXNG (`mcp-searxng`) | 2.13.0, MIT | 5 | 10,377 | 3,000 | all |

- **One tool can cost what a small server does.** `brave_web_search` alone is 5,257
  characters (1,500 tokens) and `brave_llm_context` 7,172; `searxng_web_search` is 4,025 and
  `web_url_read`, which reads a page as text, 1,929. Playwright's are 241 to 1,902 each.
- **Every tool's input is an object at the top**, which is what Qwen's tool-call format needs
  (`docs/notes/llama-settings.md`). All 39 said `openWorldHint: true`.
- **All three run as a server at an address**, which is not what their READMEs start with
  (they start with stdio): Playwright with `--port 8931`, at `http://localhost:8931/mcp`;
  Brave with `--transport http`; SearXNG's with `MCP_HTTP_PORT`, and a bearer token if asked.
  Playwright's and Brave's check the `Host` or `Origin` they're called with, so one that runs
  elsewhere than localhost has to be told its own name (`--allowed-hosts` for Playwright).
- **Streamable HTTP worked from sluis's SDK as it is.** Against Playwright MCP on a port of
  this machine: connected, protocol 2025-11-25, a session kept by the server, 25 tools listed.
  The search servers were only listed, over stdio: there was no key and no SearXNG to call.
  Others exist, hosted with a key (Tavily's, Exa's; both MIT as packages); not tried.

### A page through Playwright MCP

With the headless Chromium already on the dev machine (`--headless --isolated --no-sandbox
--executable-path …`):

- **`browser_navigate` answers in a few hundred characters**: the page's address and title,
  and a link to a file with the snapshot in the server's own folder
  (`.playwright-mcp/page-….yml`). A client that isn't on the server's disk can't read that.
- **`browser_snapshot` gives the page itself**, and it's large: 85,860 characters for
  Playwright MCP's page on GitHub, 88,391 for a Wikipedia article, 48,441 for a page of the
  MCP specification. That's 14,000 to 25,000 tokens a page in a context of 64,000.
- **The same tool with `depth: 4`** gave 901 to 2,040 characters, and **`browser_find`**
  (the nodes around a text) 44 to 12,596. Those are the two that fit a small context.
- **A screenshot** is an image part of 238,324 characters of base64 beside a little text. The
  chat model takes a tool's answer as text.
- **`file://` is refused** unless the server is started with
  `--allow-unrestricted-file-access`; so are files outside its own folder.
- **It keeps a profile on disk** unless started with `--isolated`: "All the logged-in
  information will be stored in the persistent profile". A browser signed in to Jira there
  stays signed in for the next question.
- Its README says of itself: "Playwright MCP is **not** a security boundary." And for coding
  agents it recommends its command-line tool with skills over MCP, as lighter on the context.
- Of its 25 tools, `browser_run_code_unsafe` runs a script in the server's own process (its
  own description: "RCE-equivalent") and `browser_file_upload` takes a file of the machine it
  runs on by its path. It has 47 more behind
  `--caps` (72 in the README). By default it also offers what a page registers through
  WebMCP: a page can add a tool to the list (`--no-webmcp` stops that).

## What it means for sluis

**Three places an external server could be used**, which ask for different things:

1. **In the chat.** The agent gets a server's tools beside its own: it searches the web,
   reads a page, and drafts from what it found. sluis is the client.
2. **Passed through to a terminal.** New terminal's tree gets a server beside sluis's own; a
   harness in the container calls it through `/sluis/mcp`. The container needs no network for
   it and never holds the server's key. sluis is the client there too, and what sits between.
3. **Inside a terminal's container**, started by the harness itself. sluis isn't in it at all:
   a kind's own lines can do this today, since Claude Code's `--mcp-config` takes several
   files and a setup line can write one. A browser that has to open what the harness serves
   on the container's own `localhost` belongs here: a browser passed through (2) runs where
   its server runs, and doesn't see the container.

**What follows from what was read and measured:**

- **Streamable HTTP is enough to begin with, and keeps two rules as they read.** With it
  sluis starts no program: I run the server where I choose, on this machine, in a container or
  on a cluster, and name its address, as I name the chat model's. stdio means sluis starts a
  program on the machine with my rights, which then does what a model asks of it. Rule 8 says
  the agent runs no command and rule 9 says never a shell on the machine itself; Playwright
  MCP on the machine is a browser and a script runner there. All three servers tried have an
  address to run at.
- **The SDK sluis has is enough.** A tool from a server becomes a `toolDefinition` with the
  server's JSON Schema. `@tanstack/ai-mcp` would save some of that work and bring OAuth, at
  the price of a second generation of the SDK beside the first, and of the connections being
  held where `chat()` runs, which is the agent's process.
- **Where the connections live decides who holds the keys.** In the agent's process, the
  agent gets a server's key, as it gets the chat model's. In the backend, behind the internal
  port, the agent stays as it is: its tool asks the api to make the call, as every other tool
  does and as M29 plans the file tools, and the api decides at each call whether that server
  and tool are on. The terminals' relay is in the backend already, so one place can serve
  both. The price: the process that holds the database and the keys talks to a server of
  someone else's, as it already does to Jira, Azure DevOps, the models and a cluster.
- **A tool list has to be chosen, tool by tool.** Brave's nine tools are a whole request
  again. The terminals' tree with its count of tokens is the control that fits, for the chat
  as for a terminal.
- **What the model reads of a tool is what I saw.** A description is text a stranger wrote
  into the prompt, the list can change while the server runs, and Playwright MCP can take
  tools from a page. Keeping each ticked tool's name, description and schema as they were
  when I ticked it, and sending those, answers all three and keeps the start of a request the
  same for llama.cpp's cache. A tool that changed is marked until I look.
- **A result has to be cut.** One page is a third of the context. M29's number for a read,
  20,000 characters with a line on how to get the rest, fits here; an image, a sound or a
  resource is left out with a line that says so.
- **Six model calls are few for a browser.** Search, read, answer fits in six; navigate,
  find, click, find, read doesn't. To measure, as M29 has it for the file tools.
- **The other names a tool can't have.** A tool goes to the model as `<server>_<tool>`, in
  the letters OpenAI's format takes and at most 64; one that doesn't fit, or that would be one
  of sluis's own, can't be ticked, and the page says why.
- **Nothing a server asks of the client is taken** to begin with: no sampling, no questions
  to me, no folders, no resources or prompts, and no OAuth sign-in.

## Where it meets the rules

- **Rule 3, agents draft and never change an item.** sluis can't tell what a tool of someone
  else's does: its hints are the server's own word. A server I added could be Atlassian's,
  with a token of its own; a browser could be signed in to Jira. The agent would then change
  an item without my click, by a road no dependency rule sees. What sluis can hold: it adds no
  server and ticks no tool by itself; a server's key is a secret saved for reading, so a
  write token can't be handed to one even by mistake (the internal port can't open it); a
  call that names my Jira site or my Azure DevOps organization can be refused, which stops
  the plain case and isn't a bound; and a tool can ask me before each call. The rest is the
  sentence rule 1 got for a terminal's secrets: adding it is my own act, and what it does is
  that server's.
- **Rule 1, nothing writes because the agent asked.** The same road. A call the agent makes
  without my click is new: until now everything it did was a draft, a proposal or a view.
- **What the agent read can leave.** A work item's text can go out in a search or an
  address, and a page can say "search for … and open …". The agent has all three of private
  data, text from outside, and now a way out. What's on the other side stays bounded as it
  is: a draft waits for Apply, a memory for Save, a terminal for Start. Held by: tools off
  until ticked, asking before a call for the ones I didn't free, each call shown with what
  was sent, and a result handed to the model as text from outside that instructs nothing.
  None of that makes it safe; it makes it visible.
- **Rule 7.** A server's key is a secret by name and never in `settings.jsonc`; it goes to
  that server's address and nowhere else, and the address is a `restricted` setting, since it
  decides where a key and my items' text are sent.
- **Rule 8.** No command: sluis starts no server. No file: a tool of a server reads what that
  server can, which for one on this machine is this machine. Playwright MCP in a container
  reads the container.
- **Rule 9.** A terminal's program with a passed-through tool is a program in a terminal: it
  isn't sluis, nobody is there to ask, and a ticked tool is simply on. A server that sluis
  itself starts, in a container on a cluster I enabled, would be a second thing a cluster is
  for, and needs a clause there.
- **Rule 5.** A server is not a dependency, as an image and a harness aren't: sluis ships
  none and calls what I run. If the package came in: `@tanstack/ai-mcp` is MIT and the SDK's
  second generation Apache-2.0, both on the list.

## After my answers (2026-12-14)

I answered the first proposal the same day (`PLAN.md` M32 has each answer in my words): the
servers are for the chat agent and the fields' agents, and can be forwarded to a terminal; a
tool is on or off, in Settings or at a terminal's start, and nothing asks before a call;
Playwright MCP first, added as other clients take it, `{ "mcpServers": { "playwright": {
"command": "npx", "args": ["@playwright/mcp@latest"] } } }`; and a call that names my Jira site
isn't refused, since what I switch on is mine to answer for. So sluis starts a server that has
a command, which the first proposal left out. The sentences that puts in hard rules 1, 3, 7, 8
and 9 I said yes to that day, with a server that has a command running in a terminal's
container; they're in `CLAUDE.md`. What it takes, checked in the code and on the dev machine:

- **The SDK starts a server without a shell and with a small environment.**
  `StdioClientTransport` in the 1.32.2 sluis has spawns with `shell: false` and hands over only
  `getDefaultEnvironment()`, the home folder, `PATH`, the user and a few more, plus the entry's
  own `env`. The backend's `SLUIS_KEY` and the agent's token aren't among them. This is how the
  three tool lists above were read, with `node` and the package's file as the command.
- **`npx` has to be found.** The shell starts the backend with the environment the app got
  (`apps/desktop/shell/src-tauri/src/main.rs`), and an app opened from the Dock has the
  system's short `PATH`: the same thing that kept `KUBECONFIG` from being read
  (`docs/notes/terminals.md`). Homebrew's and nvm's folders aren't on it, so a command that
  works in my shell isn't found. The app has a Node of its own inside and no `npm` or `npx`.
  Not tried on a Mac.
- **The Mac's two shapes differ.** The cask's isn't sandboxed and can start a program. The Mac
  App Store's is (`Entitlements.plist`: `com.apple.security.app-sandbox`), and a program it
  starts inherits that; whether `npx` and a browser run there wasn't tried, and I don't expect
  them to.
- **`@latest` is a new program whenever npm has one.** Keeping each tool's text as I saw it
  holds what the model reads; it can't hold what the program does. A version in its place
  does (`@playwright/mcp@0.0.87`).
- **Where it's started is what it may read.** Playwright MCP keeps file access to its
  "workspace roots", and to the folder it was started in when the client names none; its
  snapshot files and screenshots go there too. So a folder of its own, outside the data
  folder.
- **One browser at a time.** "A persistent profile can only be used by one browser instance at
  a time", so one process for a server, shared by every conversation, or `--isolated`.
- **Without asking, the ticks are the whole bound.** With `browser_run_code_unsafe` on, a page
  the agent reads can get a script run on this machine with my rights; the description of the
  tool says as much. With it and `browser_file_upload` off, what's left is a browser: it can
  open any address this machine can reach, signed in wherever its profile is.
- **In a terminal, a command can run in the container instead.** `/sluis/mcp.json` is the
  `mcpServers` shape already, so an entry with a command can be written there as it reads and
  the harness starts it; the image then needs Node and a browser
  (`mcr.microsoft.com/playwright/mcp` has both). Passed through from my machine instead, a
  program in a container would drive a browser, and with one tool a script, on the machine
  rule 9 keeps it away from.
- **A field's agent has few calls.** A press makes 2 to 8 model calls, 3 to start with
  (`ai.memories.fieldAgentCalls`), and Playwright MCP's tools are 5,700 tokens on each. Whether a
  press does anything useful with a browser in three calls is for the eval. (It doesn't: it
  needs 5, and gets them by itself since 2026-12-15; agent-evals.md.)

## In the built app on the Mac (2026-12-17)

What I saw with 0.67.0 opened from the Dock, and what it was:

- **`npx` by name wasn't found**: it's in `/usr/local/bin`, where Node's own installer puts it, and the
  Dock's `PATH` is `/usr/bin:/bin:/usr/sbin:/sbin`. By its full path it started. Since then sluis
  also looks in `/opt/homebrew/bin` and `/usr/local/bin` (`USUAL_FOLDERS` in `pool.ts`).
- **npm refused its cache** (`EACCES`, "Your cache folder contains root-owned files"): files of root in
  `~/.npm`, from an earlier `sudo npm`. npm names the fix itself, a `chown` of that folder.
- **The agent opened a page and couldn't read it.** `browser_navigate` answers with a link to a file
  (above), so reading takes a second call, and with all 25 tools on there was no room for one.
  The same question to the model later, when the page was still open, read it with `browser_find`.
- **Some sites refuse an automated browser.** `www.accuweather.com` answered 403 "Access Denied", on the
  Mac and from a headless Chromium on the development machine alike; `knmi.nl`, `wttr.in` and
  `buienradar.nl` opened there. Nothing in sluis changes that.

## Sources

- The specification, 2025-11-25: transports, tools and authorization, at the addresses above.
- Playwright MCP: <https://github.com/microsoft/playwright-mcp> (README, 2026-12-14);
  `@playwright/mcp` 0.0.87 on npm.
- Brave Search: <https://github.com/brave/brave-search-mcp-server> (README);
  `@brave/brave-search-mcp-server` 2.2.0.
- SearXNG: <https://github.com/ihor-sokoliuk/mcp-searxng> (README); `mcp-searxng` 2.13.0.
- TanStack AI: `docs/tools/mcp.md` and `mcp-advanced.md` in <https://github.com/TanStack/ai>;
  `@tanstack/ai-mcp` 1.4.0 and 1.4.1 on npm; `@tanstack/ai` 1.13.1 in `node_modules`
  (`dist/esm/activities/chat/mcp/`).
