/**
 * An item's discussion in the details (PLAN.md section 15, "Discussion"): its comments from the
 * tool, newest first, with a box above them to add one, the way Azure DevOps shows it.
 *
 * Comment posts it to the tool at once: it's an explicit click, a change like an edit in the
 * list (`POST /api/edits`, an `add-comment` draft applied in the same request), and the re-read
 * after it brings the comment back as the tool stored it. Save or send's shortcut (⌘Enter or Ctrl+Enter) posts too. The
 * agent can read an item's comments but can't propose one. A draft item has no discussion until
 * it's in the tool.
 */
import { COMMENT_LIMIT, SOURCE_LABELS, type ItemComment, type WorkItem } from "@planner/core";
import { useState, type KeyboardEvent } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useChanges } from "@/lib/changes";
import { canWrite, NOT_WRITABLE } from "@/lib/editing";
import { dateTime } from "@/lib/format";
import { useMeta } from "@/lib/queries";
import { useSendKeys } from "@/lib/shortcuts";

export function Discussion({ item, comments, draftItem }: { item: WorkItem; comments: readonly ItemComment[]; draftItem: boolean }) {
  const { data: meta } = useMeta();
  const { submit } = useChanges();
  const send = useSendKeys();
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const system = item.source.system;
  const tool = SOURCE_LABELS[system];
  const writable = canWrite(meta, item);
  const removed = item.status === "removed";
  const newestFirst = [...comments].reverse();

  if (draftItem) return <p className="text-sm text-muted-foreground">Comments can be added once it's in {tool}.</p>;

  const post = async () => {
    const body = text.trim();
    if (!body || posting || !writable) return;
    setPosting(true);
    const outcome = await submit({ kind: "add-comment", itemId: item.id, body });
    setPosting(false);
    // The toast says how it went; what didn't go stays in the box, to try again.
    if (outcome.status === "applied") setText("");
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (send.pressed(event)) {
      event.preventDefault();
      void post();
    }
    // With something typed, Escape leaves the box and keeps the details open.
    if (event.key === "Escape" && text.trim()) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {!removed && (
        <form
          aria-label="Add a comment"
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void post();
          }}
        >
          <Textarea
            aria-label="Comment"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={keys}
            rows={3}
            maxLength={COMMENT_LIMIT}
            disabled={posting || !writable}
            placeholder={writable ? "Add a comment. Markdown works." : "Comments can't be added from here yet."}
            className="max-h-[40dvh] overflow-y-auto"
          />
          <div className="flex items-center justify-end gap-2">
            {!writable && <p className="mr-auto text-xs text-muted-foreground">{NOT_WRITABLE(meta, item)}</p>}
            {writable && text.trim() && <p className="mr-auto text-xs text-muted-foreground">Posts to {tool} at once.</p>}
            <Button type="submit" size="sm" disabled={posting || !writable || !text.trim()} title={send.words || undefined}>
              {posting ? "Posting…" : "Comment"}
            </Button>
          </div>
        </form>
      )}

      {newestFirst.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ol aria-label="Comments" className="flex flex-col gap-3">
          {newestFirst.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1 rounded-md border px-3 py-2" data-comment={comment.id}>
              <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{comment.author?.name ?? "Someone"}</span>
                <time dateTime={comment.createdAt}>{dateTime(comment.createdAt)}</time>
                {comment.updatedAt && <span title={`Edited ${dateTime(comment.updatedAt)}`}>(edited)</span>}
              </p>
              {comment.body.trim() ? <Markdown>{comment.body}</Markdown> : <p className="text-sm text-muted-foreground">(no text)</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
