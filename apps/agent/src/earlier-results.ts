/**
 * The results of MCP servers' tools from earlier questions, shortened before the conversation
 * goes to the model (PLAN.md M32, "Earlier results in a conversation"). One is up to a tenth of
 * the model's context (core's `resultMaxChars`), and the chat panel sends each again with every
 * question: once a newer question
 * is asked, it goes back as its first lines and a line that says the rest was left out
 * (core's `mcpResultShortened`). The question being answered keeps its results whole. Nothing
 * else in the conversation changes.
 */
import { mcpResultShortened } from "@planner/core";

interface MessageLike {
  role?: unknown;
  content?: unknown;
}

export function withEarlierResultsShortened<T>(messages: readonly T[]): T[] {
  const lastQuestion = messages.map((message) => (message as MessageLike).role).lastIndexOf("user");
  return messages.map((message, index) => {
    const { role, content } = message as MessageLike;
    if (index > lastQuestion || role !== "tool" || typeof content !== "string") return message;
    const shortened = mcpResultShortened(content);
    return shortened === content ? message : { ...message, content: shortened };
  });
}
