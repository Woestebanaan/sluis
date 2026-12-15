/**
 * The results of MCP servers' tools from earlier questions, shortened before the conversation
 * goes to the model (PLAN.md M32, "Earlier results in a conversation"). One is up to a tenth of
 * the model's context (core's `resultMaxChars`), and the chat panel sends each again with every
 * question: once a newer question is asked, it goes back as its first `keep` characters, a
 * hundredth of the context (core's `earlierResultChars`), and a line that says the rest was left
 * out (core's `mcpResultShortened`). The question being answered keeps its results whole. Nothing
 * else in the conversation changes. When a question nears the context, compaction clears the
 * oldest results whole (compaction.ts), these first.
 */
import { mcpResultShortened } from "@planner/core";

interface MessageLike {
  role?: unknown;
  content?: unknown;
}

export function withEarlierResultsShortened<T>(messages: readonly T[], keep: number): T[] {
  const lastQuestion = messages.map((message) => (message as MessageLike).role).lastIndexOf("user");
  return messages.map((message, index) => {
    const { role, content } = message as MessageLike;
    if (index > lastQuestion || role !== "tool" || typeof content !== "string") return message;
    const shortened = mcpResultShortened(content, keep);
    return shortened === content ? message : { ...message, content: shortened };
  });
}
