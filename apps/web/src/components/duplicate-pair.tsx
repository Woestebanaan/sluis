/**
 * A possible duplicate as the app shows it (PLAN.md section 13): the judge's verdict, how
 * sure it is and why, or the word match before it has looked, and my two answers. Deciding
 * stores the decision in this app and changes nothing in Jira or Azure DevOps. "Same work" links
 * the pair too: two items of one tool by that tool's own Duplicate link, drafted for me to
 * apply; across the tools in this app, since neither can link to the other's items.
 */
import { SCOPE_LABELS, type PairScope } from "@planner/core";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useChanges } from "@/lib/changes";
import { useAiOn } from "@/lib/queries";
import { cn } from "@/lib/utils";

const VERDICT_LABELS = { duplicate: "Duplicate", overlap: "Overlap", related: "Related", different: "Different" } as const;

export function VerdictBadge({ verdict, confidence, score, scope }: { verdict?: keyof typeof VERDICT_LABELS | undefined; confidence?: number | undefined; score: number; scope?: PairScope | undefined }) {
  // While AI is off there's no judge to wait for (CLAUDE.md, hard rule 10).
  const ai = useAiOn();
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {verdict ? (
        <Badge variant="outline" className={cn(verdict === "duplicate" && "border-amber-500 text-amber-800 dark:text-amber-300")}>
          {VERDICT_LABELS[verdict]}
          {confidence !== undefined && <span className="tabular-nums">{Math.round(confidence * 100)}%</span>}
        </Badge>
      ) : (
        <span title={ai ? "The AI judge hasn't looked at this pair yet." : "How alike their words are."}>{Math.round(score * 100)}% match</span>
      )}
      {scope && <span>{SCOPE_LABELS[scope]}</span>}
    </span>
  );
}

export function DecisionButtons({ pairId, label }: { pairId: string; label: string }) {
  const { decide } = useChanges();
  const [busy, setBusy] = useState(false);
  const run = async (decision: "same" | "different") => {
    setBusy(true);
    try {
      await decide(pairId, decision, label);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void run("same")} title={"Records it here and links the two: in one tool, by a draft of its own Duplicate link for you to apply; across the tools, in this app."}>
        <Check />
        Same work
      </Button>
      <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => void run("different")} title={"It won't be suggested again."}>
        <X />
        Not the same
      </Button>
    </span>
  );
}
