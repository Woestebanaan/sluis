CREATE TABLE "skill_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"op" jsonb NOT NULL,
	"reason" text,
	"status" text NOT NULL,
	"thread_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "skill_loads" (
	"name" text PRIMARY KEY NOT NULL,
	"loads" integer NOT NULL,
	"loaded_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "skill_changes_seen_at_idx" ON "skill_changes" USING btree ("seen_at","created_at");