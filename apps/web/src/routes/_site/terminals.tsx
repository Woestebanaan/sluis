import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TerminalsPage } from "@/components/terminals/terminals-page";

const searchSchema = z.object({
  /** The item whose details are open beside the page. */
  focus: z.string().min(1).optional().catch(undefined),
  /** The selected terminal. Without one, the first of the list. */
  terminal: z.string().min(1).max(64).optional().catch(undefined),
  /** New terminal is open; with `for`, on that item as its task; with `proposal`, filled in from what the chat agent proposed. */
  new: z.literal(true).optional().catch(undefined),
  for: z.string().min(1).max(200).optional().catch(undefined),
  proposal: z.string().min(1).max(40).optional().catch(undefined),
});

/** The Terminals page (PLAN.md M31). */
export const Route = createFileRoute("/_site/terminals")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: TerminalsPage,
});
