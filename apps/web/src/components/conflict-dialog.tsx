/**
 * Shown when the tool changed an item after I opened it: what it has now next to my
 * change, then "Apply mine anyway" or "Discard mine" (PLAN.md sections 10 and 15).
 */
import { displayId, SOURCE_LABELS, type ApplyResult } from "@planner/core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Conflict = Extract<ApplyResult, { status: "conflict" }>;

export function ConflictDialog({
  conflict,
  busy,
  onApplyAnyway,
  onDiscard,
}: {
  conflict: Conflict | null;
  busy: boolean;
  onApplyAnyway: () => void;
  onDiscard: () => void;
}) {
  const tool = conflict ? SOURCE_LABELS[conflict.current.source.system] : "";
  return (
    // Closing it without a choice would leave the draft hanging, so the only ways out are the two buttons.
    <Dialog open={conflict !== null}>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()} className="sm:max-w-2xl">
        {conflict && (
          <>
            <DialogHeader>
              <DialogTitle>
                {displayId(conflict.current)} changed in {tool}
              </DialogTitle>
              <DialogDescription>
                Someone changed it in {tool}, or the sync brought in a newer version, after you opened it. Nothing was written. Here's what {tool} has now, next to your change.
              </DialogDescription>
            </DialogHeader>

            {conflict.rows.length > 0 && (
              <div className="max-h-80 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Field</th>
                      <th className="px-3 py-2 font-medium">In {tool} now</th>
                      <th className="px-3 py-2 font-medium">Yours</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflict.rows.map((row) => (
                      <tr key={row.label} className="border-t align-top">
                        <th scope="row" className="px-3 py-2 text-left font-medium">
                          {row.label}
                        </th>
                        <td className="px-3 py-2 break-words whitespace-pre-wrap">{row.current}</td>
                        <td className="px-3 py-2 break-words whitespace-pre-wrap">{row.draft}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {conflict.changes.length > 0 && (
              <div className="text-sm">
                <p className="font-medium">What changed in {tool} since you opened it</p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {conflict.changes.map((change) => (
                    <li key={change.label}>
                      {change.label}
                      {change.from !== undefined || change.to !== undefined ? `: ${change.from ?? "none"} → ${change.to ?? "none"}` : " changed"}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={onDiscard}>
                Discard mine
              </Button>
              <Button disabled={busy} onClick={onApplyAnyway}>
                Apply mine anyway
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
