/**
 * One agent turn is one question from the person, and its drafts are one batch (PLAN.md
 * section 11). A turn can take more than one request: after a client tool such as
 * show_view, the browser sends the conversation again to continue. The batch id comes
 * from the thread and the question, so those requests share it.
 */
import { createHash } from "node:crypto";
import type { AgentTurn } from "@planner/tools";

interface MessageLike {
  id?: unknown;
  role?: unknown;
  content?: unknown;
  parts?: unknown;
}

function textOf(message: MessageLike): string {
  if (typeof message.content === "string") return message.content;
  const parts = Array.isArray(message.parts) ? message.parts : Array.isArray(message.content) ? message.content : [];
  return parts
    .map((part: unknown) => {
      const value = part as { type?: unknown; content?: unknown; text?: unknown };
      return value.type === "text" ? String(value.content ?? value.text ?? "") : "";
    })
    .join(" ");
}

export function turnOf(threadId: string, messages: readonly unknown[]): AgentTurn {
  const list = messages as MessageLike[];
  let index = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.role === "user") {
      index = i;
      break;
    }
  }
  const question = index >= 0 ? list[index]! : undefined;
  const text = question ? textOf(question).trim() : "";
  const key = typeof question?.id === "string" && question.id ? question.id : `${index}:${text}`;
  const hash = createHash("sha256").update(`${threadId}\n${key}`).digest("hex").slice(0, 24);
  return {
    batchId: `bat_agent_${hash}`,
    threadId,
    ...(text ? { summary: text.length > 200 ? `${text.slice(0, 199)}…` : text } : {}),
  };
}
