/** Live updates (PLAN.md section 9): the worker and the apply path NOTIFY, and the api forwards to browsers. */
import { PLANNER_EVENTS_CHANNEL, type PlannerEvent } from "@planner/core";
import { sql } from "drizzle-orm";
import type { Db } from "./client";

export async function notifyEvent(db: Db, event: PlannerEvent): Promise<void> {
  await db.execute(sql`SELECT pg_notify(${PLANNER_EVENTS_CHANNEL}, ${JSON.stringify(event)})`);
}
