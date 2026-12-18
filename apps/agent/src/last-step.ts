/**
 * The last model call of a question answers it (PLAN.md M32, "How many model calls a question and
 * a press get"). A question makes model calls with tools while the conversation leaves room in the
 * model's context for one more (core's model-context.ts: what that call writes, a result, and
 * what the call after it writes to answer), and at most `calls` of them, against a model that
 * keeps calling. So how many it gets follows from the context its server has, which differs
 * with each llama.cpp (context.ts). Before that, older tool results are cleared from what the
 * model is sent (compaction.ts), which makes room again, and a server's result is cut shorter
 * where less than a whole one fits (`roomOf`), so a page that was opened still gets read. The
 * call that finds no more room, or that is the last of `calls`, gets no tools, and a note from
 * the app asks for an answer from what the tools found. Without that, a last call that asked for
 * tools would leave their results unread: the chat ended on a step, with no answer.
 *
 * The note says which of the two it was. Where the context is full it says so with the numbers,
 * and what the MCP servers' tools take of it, for the person to hear: told only that its steps
 * were used, the model made up a reason of its own (2026-12-17).
 *
 * What a call is sent is counted with the server's own count of the call before (what it was sent
 * and what it wrote) and the change in characters since: the results that came, counted as few
 * tokens, less the results cleared, counted as many, so the count errs on the side of too much.
 * The first call always has tools: nothing has been counted yet, and the agent's prompt and tools
 * in characters would count half as much again as they are (a 32,768-token context then got no
 * tool at all). From a server that doesn't count, the whole call is counted in characters from
 * the second call on.
 *
 * The tools are left out rather than kept with tool_choice "none": llama.cpp still shows
 * them to the model then, and the model wrote a tool call out as text instead of answering.
 * Without them the prompt's cached prefix doesn't match, which costs one slower call.
 */
import { aboutTokens, CONTEXT_WHEN_UNSAID, mayUseTools, mcpToolSize, nextResultChars, tokensOfChars, type AgentMcpTool } from "@planner/core";
import { convertSchemaToJsonSchema, type ChatMiddleware, type ChatMiddlewareConfig } from "@tanstack/ai";
import { log } from "@planner/telemetry";
import type { ContextSource } from "./context";

/** What the last of a question's calls is told when it used all the calls it gets. */
export const LAST_STEP_NOTE =
  "(From the app, not the person: this question has used all its steps, so tools are off now. Answer with what the tools returned: what you found, what you couldn't check, and what the person could ask next. Don't say you'll look further.)";

/** The MCP servers' tools a question carries: how many, and about what they take of it, as Settings › AI › MCP servers counts them. */
interface ServerToolsCarried {
  count: number;
  tokens: number;
}

const serverToolsCarried = (tools: readonly AgentMcpTool[]): ServerToolsCarried => ({ count: tools.length, tokens: aboutTokens(tools.reduce((sum, tool) => sum + mcpToolSize(tool.name, tool), 0)) });

const number = (count: number) => count.toLocaleString("en-US");

/** What the last call is told when the context has no room for another: why, in numbers, and what makes room. */
export function outOfRoomNote(tokens: number, contextTokens: number, tools: ServerToolsCarried): string {
  const carried = tools.count > 0 ? ` The ${tools.count === 1 ? "tool" : `${number(tools.count)} tools`} of MCP servers that ${tools.count === 1 ? "is" : "are"} on ${tools.count === 1 ? "takes" : "take"} about ${number(tools.tokens)} of those with every question.` : "";
  const room = `${tools.count > 0 ? "switching off the tools they don't need in Settings, under AI, MCP servers, " : ""}a new conversation, or a model with a larger context`;
  return `(From the app, not the person: the model's context is full, so tools are off now. This question fills about ${number(tokens)} of its ${number(contextTokens)} tokens.${carried} Answer with what the tools returned: what you found and what you couldn't check. If something is missing from your answer, say why: the model's context is full, with those numbers, and what makes room is ${room}. Don't give another reason, and don't say you'll look further.)`;
}

/** The room one turn or press has in its model's context, as it was last counted. */
export interface Room {
  /** The model's context in tokens. */
  context: () => Promise<number>;
  /** The conversation is at so many tokens now: what a call was sent and what it wrote. */
  counted: (tokens: number) => void;
  /** The most of the next result the model reads, in characters: less where room is short (core's `nextResultChars`). */
  resultChars: () => Promise<number>;
}

/** `context`: the model's context, as its server says (context.ts). Left out: CONTEXT_WHEN_UNSAID. Made new for each turn and press. */
export function roomOf(context?: ContextSource): Room {
  let tokens = 0;
  const contextTokens = async () => (await context?.()) ?? CONTEXT_WHEN_UNSAID;
  return {
    context: contextTokens,
    counted: (now) => {
      tokens = now;
    },
    resultChars: async () => {
      const chars = nextResultChars(tokens, await contextTokens());
      // A call can ask for several results at once: the next one gets what this one may leave.
      tokens += tokensOfChars(chars);
      return chars;
    },
  };
}

export interface StepLimits {
  /** The most model calls a question makes, however much room its context leaves. */
  calls: number;
  /** The room it has, which this counts. */
  room: Room;
  /** The MCP servers' tools it carries, to say what they take when the room is gone. */
  serverTools?: readonly AgentMcpTool[];
}

/** Characters taken away, counted as tokens: as many as they can be, so a count never falls by more than it did. */
const REMOVED_CHARS_PER_TOKEN = 4;

/** The characters of all a call sends: its instructions, the conversation, and the tools with their schemas. */
function charsOfCall(config: ChatMiddlewareConfig): number {
  const prompts = config.systemPrompts.reduce((sum, prompt) => sum + (typeof prompt === "string" ? prompt : JSON.stringify(prompt)).length, 0);
  const tools = config.tools.reduce((sum, tool) => sum + tool.name.length + tool.description.length + JSON.stringify(convertSchemaToJsonSchema(tool.inputSchema, { io: "input" }) ?? {}).length, 0);
  return prompts + JSON.stringify(config.providerMessages ?? config.messages).length + tools;
}

export function answerOnLastStep(limits: StepLimits): ChatMiddleware {
  /** The server's count after the call before (what it was sent and what it wrote), and the characters of the conversation it was sent. */
  let counted: { tokens: number; chars: number } | undefined;
  /** The characters of the conversation the call under way is sent. */
  let sending = 0;
  return {
    name: "answer-on-last-step",
    onConfig: async (ctx, config) => {
      if (ctx.phase !== "beforeModel") return;
      // What compaction left of the conversation, when it cleared something for this call (compaction.ts runs first).
      sending = JSON.stringify(config.providerMessages ?? config.messages).length;
      let note = LAST_STEP_NOTE;
      if (ctx.iteration < limits.calls - 1) {
        if (ctx.iteration === 0) return;
        const change = counted ? sending - counted.chars : 0;
        const tokens = counted ? counted.tokens + (change >= 0 ? tokensOfChars(change) : Math.floor(change / REMOVED_CHARS_PER_TOKEN)) : tokensOfChars(charsOfCall(config));
        const contextTokens = await limits.room.context();
        if (mayUseTools(tokens, contextTokens)) {
          // The server's own count comes after the call, when it counts; from one that doesn't, this is what the next result goes by.
          limits.room.counted(tokens);
          return;
        }
        note = outOfRoomNote(tokens, contextTokens, serverToolsCarried(limits.serverTools ?? []));
        log.info(`A question, or a press of a field's agent, answered early: its model's context had no room for another call with tools (about ${number(tokens)} of ${number(contextTokens)} tokens).`);
      }
      // Only for this call: the canonical history the chat keeps doesn't get the note.
      return { tools: [], providerMessages: [...(config.providerMessages ?? config.messages), { role: "user", content: note }] };
    },
    onUsage: (_ctx, usage) => {
      if (usage.promptTokens <= 0) return;
      counted = { tokens: usage.promptTokens + usage.completionTokens, chars: sending };
      limits.room.counted(counted.tokens);
    },
  };
}
