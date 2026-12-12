-- A change to a field's memory that the chat agent proposed (PLAN.md M30, `remember`): it waits
-- here until I save it or drop it in the app's own window. Adds one table and its index; nothing
-- that's there changes.
CREATE TABLE "memory_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"field" text NOT NULL,
	"op" jsonb NOT NULL,
	"was" text,
	"becomes" text,
	"reason" text,
	"status" text NOT NULL,
	"thread_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "memory_changes_seen_at_idx" ON "memory_changes" USING btree ("seen_at","created_at");