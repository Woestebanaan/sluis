/**
 * "Scan for duplicates" on one item (PLAN.md section 13), the only way duplicates are looked
 * for: the worker compares it with every open item, by meaning and by words, and shows the ten
 * closest at once, then the AI judge gives them a verdict, in about 10 seconds. It reads and
 * suggests; nothing changes in Jira or Azure DevOps.
 */
import type { ItemScan } from "@planner/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, ScanSearch } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { queryKeys, useAiOn } from "@/lib/queries";
import { judgedSummary, type ScanVerdict } from "@/lib/scan-summary";

/** While a scan waits or runs, its state is read this often. The pairs it finds come through live updates. */
const POLL_MS = 500;

const busy = (scan: ItemScan | undefined) => scan?.state === "queued" || scan?.state === "running";

/** The item's last scan, and Scan. While one runs, its state is read every half second. */
export function useDuplicateScan(itemId: string, { enabled = true }: { enabled?: boolean } = {}) {
  const client = useQueryClient();
  const scan = useQuery({
    queryKey: ["duplicate-scan", itemId],
    queryFn: () => api.duplicateScan(itemId),
    refetchInterval: (query) => (busy(query.state.data) ? POLL_MS : false),
    enabled,
  });
  const start = useMutation({
    mutationFn: () => api.scanDuplicates(itemId),
    onSuccess: () => client.invalidateQueries({ queryKey: ["duplicate-scan", itemId] }),
  });
  // When it finishes, the item's pairs have changed: read them again.
  const was = useRef(scan.data?.state);
  useEffect(() => {
    if (busy({ state: was.current ?? "none" }) && !busy(scan.data)) void client.invalidateQueries({ queryKey: [...queryKeys.items, itemId] });
    was.current = scan.data?.state;
  }, [scan.data, client, itemId]);
  return { scan: scan.data, start, running: busy(scan.data) || start.isPending };
}

/** What the last scan did, in a sentence. `verdicts`: the judge's, on the pairs it left. */
function scanSummary(scan: ItemScan, now: number, verdicts: readonly (ScanVerdict | undefined)[], ai: boolean): string {
  if (scan.state === "queued") return "Waiting for the worker…";
  if (scan.state === "running") return ai ? "Comparing it with every open item, by meaning and by words; then the AI judge looks at the closest. While someone chats with the model, the judge waits its turn." : "Comparing it with every open item, by words.";
  if (scan.state === "failed") return `The scan didn't finish. ${scan.problem ?? ""}`.trim();
  if (scan.state !== "done") return "";
  const when = scan.finishedAt ? ` Scanned ${timeAgo(scan.finishedAt, now)}.` : "";
  return `${judgedSummary(verdicts)}${when}`;
}

/** `verdicts`: the judge's verdict on each of the item's pairs not decided yet, which after a scan are the ones it left. */
export function ScanForDuplicates({ itemId, done, verdicts }: { itemId: string; done: boolean; verdicts: readonly (ScanVerdict | undefined)[] }) {
  const { scan, start, running } = useDuplicateScan(itemId);
  // While AI is off a scan compares words, and nothing says a judge (CLAUDE.md, hard rule 10).
  const ai = useAiOn();
  const summary = scan ? scanSummary(scan, Date.now(), verdicts, ai) : "";
  return (
    <div className="flex flex-col gap-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A span, so the tooltip still explains a disabled button. */}
          <span className="self-start">
            <Button size="sm" variant="outline" className="h-7" disabled={running || done} onClick={() => start.mutate()}>
              {running ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <ScanSearch />}
              {running ? "Scanning…" : scan?.state === "done" ? "Scan again" : "Scan for duplicates"}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">
          {done
            ? "Duplicates are only looked for among open items."
            : ai
              ? "Compares this item with every open item, by meaning and by words, and has the AI judge look at the ten closest. About 10 seconds. Nothing changes in the tools."
              : "Compares this item with every open item, by words. Nothing changes in the tools."}
        </TooltipContent>
      </Tooltip>
      {start.isError && (
        <p role="alert" className="text-xs text-destructive">
          {start.error.message}
        </p>
      )}
      {summary && (
        <p role={scan?.state === "failed" ? "alert" : "status"} className={scan?.state === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {summary}
        </p>
      )}
    </div>
  );
}
