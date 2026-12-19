/**
 * `/`: the view I had open last. A notification's click comes here too (PLAN.md M27, step 8):
 * `?item=<id>` for its item, `?open=drafts` for the agent's drafts.
 */
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { lastView, rememberedTools } from "@/lib/view-spec";

const searchSchema = z.object({ open: z.enum(["drafts"]).optional().catch(undefined), item: z.string().min(1).max(200).optional().catch(undefined) });

export const Route = createFileRoute("/_site/")({
  validateSearch: searchSchema,
  beforeLoad: ({ search }) => {
    // The list with the item selected, or the activity, where drafts wait.
    if (search.item) throw redirect({ to: "/views/$type", params: { type: "list" }, search: { ...rememberedTools("list"), focus: search.item }, replace: true });
    if (search.open === "drafts") throw redirect({ to: "/activity", replace: true });
    const last = lastView();
    throw redirect({ to: "/views/$type", params: { type: last.type }, search: last.search, replace: true });
  },
});
