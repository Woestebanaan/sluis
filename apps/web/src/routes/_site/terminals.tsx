import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { TerminalsPage } from "@/components/terminals/terminals-page";

const searchSchema = z.object({
  /** The item whose details are open beside the page. */
  focus: z.string().min(1).optional().catch(undefined),
});

/** The Terminals page (PLAN.md M31; a prototype so far). */
export const Route = createFileRoute("/_site/terminals")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: TerminalsPage,
});
