/**
 * Whether the chat model's server takes an MCP server's tools as the agent sends them (PLAN.md
 * M32, "A tool's input the model server takes"; issue #16). llama.cpp turns each tool's input
 * schema into a grammar when a request offers it, and one it can't turn refuses the request: with
 * that tool on, every question would fail. So switching a tool on asks first, with one request
 * that offers the tools being switched on, under their names for the model and with their schemas
 * as their servers wrote them (as `keepServerToolSchemas` sends them), and one token to answer
 * with. Nothing is called: there's no tool here to call, and the answer is thrown away.
 *
 * A refusal counts against the tools only when the same request without them is taken: a model
 * that isn't there, a key that's wrong, or a server that doesn't answer in time says nothing of
 * the tools, and the switch goes ahead without the check (`unchecked`, in words for the log).
 */
const TIMEOUT_MS = 20_000;
/** How much of what the server said of a refusal is kept: llama.cpp's says which keyword it couldn't turn. */
const MOST_WORDS = 300;

/** A tool as the request offers it. */
export interface OfferedTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ToolsTaken = { taken: true } | { refused: string } | { unchecked: string };

export interface ChatModelAt {
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
}

type Asked = { ok: true } | { ok: false; status: number; words: string } | { ok: false; status: 0; words: string };

/** The server's words for a refusal: OpenAI's `error.message`, llama.cpp's too, or its text. */
function wordsOf(text: string): string {
  let said = text;
  try {
    const json = JSON.parse(text) as { error?: unknown };
    const error = json.error;
    if (typeof error === "string") said = error;
    else if (typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string") said = (error as { message: string }).message;
  } catch {
    // Not JSON: its text as it is.
  }
  const line = said.replace(/\s+/g, " ").trim();
  return line.length > MOST_WORDS ? `${line.slice(0, MOST_WORDS)}…` : line;
}

async function ask(model: ChatModelAt, tools: readonly OfferedTool[], send: typeof fetch, timeoutMs: number): Promise<Asked> {
  try {
    const response = await send(`${model.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(model.apiKey ? { authorization: `Bearer ${model.apiKey}` } : {}) },
      body: JSON.stringify({
        model: model.model,
        messages: [{ role: "user", content: "Say OK." }],
        max_tokens: 1,
        stream: false,
        ...(tools.length > 0 ? { tools: tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } })) } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: true };
    }
    return { ok: false, status: response.status, words: wordsOf(await response.text().catch(() => "")) };
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, status: 0, words: timedOut ? `it didn't answer within ${timeoutMs / 1000} seconds` : "it couldn't be reached" };
  }
}

/**
 * Whether the chat model's server takes these tools in a request. `takenWithout`: the request
 * without tools was taken already, so a refusal is the tools'.
 */
export async function modelTakesTools(model: ChatModelAt, tools: readonly OfferedTool[], options: { send?: typeof fetch; timeoutMs?: number; takenWithout?: boolean } = {}): Promise<ToolsTaken> {
  const send = options.send ?? fetch;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const offered = await ask(model, tools, send, timeoutMs);
  if (offered.ok) return { taken: true };
  if (offered.status === 0) return { unchecked: `The chat model's server ${offered.words}.` };
  if (options.takenWithout) return { refused: offered.words || `It answered ${offered.status}.` };
  const without = await ask(model, [], send, timeoutMs);
  if (!without.ok) return { unchecked: `The chat model's server answered ${offered.status} with the tools and ${without.status === 0 ? without.words : without.status} without them.` };
  return { refused: offered.words || `It answered ${offered.status}.` };
}
