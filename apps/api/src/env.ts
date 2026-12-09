/**
 * What the public app is told about this installation rather than my work: the time zone of the
 * jobs' schedules. The connections, their tokens, who I am in each tool and the
 * models are the settings page's (packages/db/src/settings.ts, PLAN.md milestone 24). The desktop
 * app fills it in (apps/desktop/src/desktop.ts), and so does Playwright's api (e2e-server.ts).
 */
export interface ApiEnv {
  /** The time zone the jobs' schedules are in (the settings page's times). UTC when unset. */
  timeZone?: string;
}
