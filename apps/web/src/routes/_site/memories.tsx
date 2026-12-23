import { memoryNameSchema } from "@planner/core";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { MemoriesPage } from "@/components/memories-page";
import { focusSearch } from "@/lib/details";

const searchSchema = z.object({
  ...focusSearch,
  /** The memory picked in the page's menu: a field, or `knowledge` for what the agent knows. Without it, the page picks. */
  memory: memoryNameSchema.optional().catch(undefined),
});

/** The Memories page (PLAN.md M30): what the agent knows, and what each field's agent does and keeps in mind. */
export const Route = createFileRoute("/_site/memories")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: MemoriesPage,
});
