-- PLAN.md M17. The tags in use, rebuilt by the worker after every sync that changed something and
-- when it starts (rebuildTags in src/tags.ts), and a GIN index for the tag filter.
CREATE TABLE "tags" (
	"source" text NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"items" integer NOT NULL,
	"open_items" integer NOT NULL,
	"background" text,
	"text" text,
	CONSTRAINT "tags_source_project_name_pk" PRIMARY KEY("source","project","name")
);
--> statement-breakpoint
CREATE INDEX "work_items_labels_idx" ON "work_items" USING gin ("labels");