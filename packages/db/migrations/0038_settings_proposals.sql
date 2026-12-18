CREATE TABLE "settings_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"lines" jsonb NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"thread_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "settings_proposals_status_idx" ON "settings_proposals" USING btree ("status","created_at");