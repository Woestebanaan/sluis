-- The settings page's jobs: when they run (app_settings) and how their runs went (job_runs). The
-- activity's versions say which job stored them and who changed the item in the tool: two empty
-- columns, no rewrite of the table; new versions fill them, and the full sync fills in who for each
-- item's current one.
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"queue" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"summary" text,
	"problem" text
);
--> statement-breakpoint
ALTER TABLE "work_item_versions" ADD COLUMN "synced_by" text;--> statement-breakpoint
ALTER TABLE "work_item_versions" ADD COLUMN "changed_by" jsonb;--> statement-breakpoint
CREATE INDEX "job_runs_queue_started_idx" ON "job_runs" USING btree ("queue","started_at");