import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { MemoriesPage } from "@/components/memories-page";

const searchSchema = z.object({
  /** The item whose details are open beside the page. */
  focus: z.string().min(1).optional().catch(undefined),
});

/** The Memories page (PLAN.md M30): what each field's agent does and keeps in mind. */
export const Route = createFileRoute("/_site/memories")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: MemoriesPage,
});
