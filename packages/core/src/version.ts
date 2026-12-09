/**
 * What GET /api/version answers, in the desktop app (PLAN.md M27, step 9d): the version of sluis
 * that runs, and the one that opened its data folder before this start, when there was one. The
 * page's What's new shows the changelog's entries between the two, once.
 */
import { z } from "zod";

export const appVersionSchema = z.object({
  version: z.string().min(1),
  /** Missing on a first start, and for a folder from before M27's step 9a, which didn't say. */
  lastOpenedBy: z.string().min(1).optional(),
});
export type AppVersion = z.infer<typeof appVersionSchema>;
