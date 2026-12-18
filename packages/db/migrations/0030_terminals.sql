-- The terminals I started (PLAN.md M31): what the cluster doesn't keep about one. Its secrets by
-- name and never by value, and nothing of what it shows. Adds one table and its index; nothing
-- that's there changes.
CREATE TABLE "terminals" (
	"id" text PRIMARY KEY NOT NULL,
	"item" jsonb,
	"profile" jsonb NOT NULL,
	"secrets" jsonb NOT NULL,
	"context" text NOT NULL,
	"server" text NOT NULL,
	"namespace" text NOT NULL,
	"pod" text,
	"folders" jsonb NOT NULL,
	"manifest" jsonb,
	"task" text,
	"task_cut" jsonb,
	"state" text NOT NULL,
	"stage" text,
	"said" text,
	"keep_seconds" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"exit_code" integer,
	"ran_too_long" boolean DEFAULT false NOT NULL,
	"stopped" boolean DEFAULT false NOT NULL,
	"gone_at" timestamp with time zone,
	"rang_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"network_held" boolean
);
--> statement-breakpoint
CREATE INDEX "terminals_started_at_idx" ON "terminals" USING btree ("started_at");