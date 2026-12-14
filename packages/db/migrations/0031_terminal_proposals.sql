-- The terminals the agent proposed (PLAN.md M31): its text, a kind by name and an item by id,
-- never a folder or a secret. Adds one table and its index; nothing that's there changes.
CREATE TABLE "terminal_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"task" text NOT NULL,
	"kind" text NOT NULL,
	"item_id" text,
	"status" text NOT NULL,
	"terminal_id" text,
	"thread_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "terminal_proposals_status_idx" ON "terminal_proposals" USING btree ("status","created_at");