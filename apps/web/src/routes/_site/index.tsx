/**
 * `/`: the start page (start-page.tsx), which the app starts on and which shows when no page is
 * open.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { StartPage } from "@/components/start-page";
import { focusSearch } from "@/lib/details";

export const Route = createFileRoute("/_site/")({
  validateSearch: z.object(focusSearch),
  component: StartPage,
});
