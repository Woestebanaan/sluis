"use client";

import { UnifiedBoard } from "@/components/unified-board";
import { createMoveHandler, type MovePlan } from "@/lib/unified-board";
import {
  createDemoAdapters,
  sampleConfig,
  samplePlacements,
  sampleItems,
} from "@/lib/unified-board.sample";

// Set NEXT_PUBLIC_BOARD_LIVE=true once /api/board/move runs the real adapters.
const LIVE = process.env.NEXT_PUBLIC_BOARD_LIVE === "true";

// Demo: moves are simulated in the browser.
const demoMove = createMoveHandler(createDemoAdapters());

// Live: send the plan to your server, which holds the tokens and runs the real adapters.
async function serverMove(plan: MovePlan) {
  const response = await fetch("/api/board/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(plan),
  });
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({ message: response.statusText }));
    throw new Error(message);
  }
}

export default function BoardPage() {
  return (
    <main className="mx-auto flex max-w-[1400px] flex-col gap-6 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Delivery board</h1>
        <p className="text-sm text-muted-foreground">Jira and Azure DevOps cards on one board.</p>
      </header>
      <UnifiedBoard
        items={sampleItems}
        placements={samplePlacements}
        config={sampleConfig}
        onMove={LIVE ? serverMove : demoMove}
      />
    </main>
  );
}
