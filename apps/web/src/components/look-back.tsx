/**
 * Learning from a conversation, on the page (PLAN.md M29, step 2). In the agent's sidebar, what
 * /learn came to: each thing the agent proposes to keep as the card it has anywhere else, with
 * Save and Don't save (memory-change.tsx, skills/skill-change.tsx), or that there's nothing to
 * keep, which is an answer that's fine.
 *
 * And ChangeFrom, on the Memories page and in Settings, under AI, Skills: which conversation a
 * proposal is from, and the way to it, for one that still waits after I left that conversation.
 */
import type { UIMessage } from "@tanstack/ai-react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { MemoryChangeCard } from "@/components/memory-change";
import { SkillChangeCard } from "@/components/skills/skill-change";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAskAgent } from "@/lib/ask-agent";
import { lookBackOf } from "@/lib/look-back";
import { queryKeys } from "@/lib/queries";

/** What a look back came to: nothing for a message that isn't one. */
export function LookBackMessage({ message }: { message: Pick<UIMessage, "role" | "parts"> }) {
  const result = lookBackOf(message);
  if (!result) return null;
  return (
    <section aria-label="Looked back" className="flex flex-col gap-2 text-sm">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <History className="size-3.5 shrink-0" aria-hidden />
        {result.proposals.length === 0 ? "Looked back at this conversation: nothing to keep." : "Looked back at this conversation. Worth keeping for later ones, if you agree:"}
      </p>
      {result.proposals.map(({ kind, id }) => (kind === "memory" ? <MemoryChangeCard key={id} id={id} /> : <SkillChangeCard key={id} id={id} />))}
    </section>
  );
}

/** The conversation a change was proposed in, while it's among the earlier ones the sidebar lists. */
export function ChangeFrom({ threadId }: { threadId: string | null }) {
  const { openConversation } = useAskAgent();
  const chats = useQuery({ queryKey: queryKeys.chats, queryFn: api.chats, enabled: threadId !== null });
  const from = chats.data?.find((chat) => chat.id === threadId);
  if (!from) return null;
  return (
    <p className="flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
      From the conversation
      <Button type="button" variant="link" size="xs" className="h-auto min-w-0 px-0 text-xs" title="Open it in the agent's sidebar" onClick={() => openConversation(from.id)}>
        <span className="truncate">{from.title}</span>
      </Button>
    </p>
  );
}
