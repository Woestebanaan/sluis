/**
 * `/`: the start page (start-page.tsx), which the app starts on and which shows when no page is
 * open.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { StartPage } from "@/components/start-page";

const searchSchema = z.object({
  /** The item whose details are open beside the page. */
  focus: z.string().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_site/")({
  validateSearch: searchSchema,
  component: StartPage,
});
