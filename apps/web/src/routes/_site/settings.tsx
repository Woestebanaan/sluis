/**
 * `/settings`: the settings page (components/settings-page.tsx; PLAN.md section 15 and M28), and
 * what its address says: the section, part, setting or secret to bring into view.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SettingsPage } from "@/components/settings-page";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { focusSearch } from "@/lib/details";

const searchSchema = z.object({
  // An item opened while on this page, from the command menu or the agent. Going to Settings leaves the selected item behind.
  ...focusSearch,
  /** Which section shows. Left out, it's the first: Connections. */
  section: z.enum(SETTINGS_SECTIONS).optional().catch(undefined),
  /** A part of that section, which comes into view in its place: Skills under AI. */
  part: z.string().min(1).optional().catch(undefined),
  /** A setting, by its id, whose row comes into view and is marked for a moment: where a search result leads. */
  setting: z.string().min(1).optional().catch(undefined),
  /** On Secrets, a secret by its name whose Add opens with the cursor in its value: where a missing secret's link leads. Once, then it's taken out. */
  secret: z.string().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_site/settings")({
  validateSearch: (search: Record<string, unknown>) => searchSchema.parse(search),
  component: SettingsPage,
});
