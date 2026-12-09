"use client";

import { WorkGraphView } from "@/components/work-graph";
import { sampleRelations, sampleItems } from "@/lib/unified-board.sample";

// Set NEXT_PUBLIC_GRAPH_LIVE=true once /api/duplicates stores duplicate decisions.
// Until then, confirming or dismissing a duplicate only lasts until the page reloads.
const LIVE = process.env.NEXT_PUBLIC_GRAPH_LIVE === "true";

async function post(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({ message: response.statusText }));
    throw new Error(message);
  }
}

export default function GraphPage() {
  return (
    <main className="mx-auto flex max-w-[1400px] flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Work item links</h1>
        <p className="text-sm text-muted-foreground">
          How Jira and Azure DevOps work items connect, and which ones are the same work in both tools.
        </p>
      </header>
      <WorkGraphView
        items={sampleItems}
        relations={sampleRelations}
        // Store the relation: it's the only place a link between the two tools can live.
        onConfirmDuplicate={LIVE ? (relation) => post("/api/duplicates/confirm", relation) : undefined}
        // Store the pair id and pass it back through dismissedDuplicates on the next load.
        onDismissDuplicate={LIVE ? (candidate) => post("/api/duplicates/dismiss", { id: candidate.id }) : undefined}
      />
    </main>
  );
}
