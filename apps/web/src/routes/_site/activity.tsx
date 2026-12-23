/**
 * `/activity`: every item's activity in one list, with the drafts that wait first
 * (components/activity-page.tsx; PLAN.md section 15, "Routes").
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ActivityPage } from "@/components/activity-page";

const searchSchema = z.object({
  /** The item whose details are open beside the page. */
  focus: z.string().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_site/activity")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: ActivityPage,
});
