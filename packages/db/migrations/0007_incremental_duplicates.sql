CREATE TABLE "duplicate_scans" (
	"item_id" text PRIMARY KEY NOT NULL,
	"revision" text NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "embeddings" ADD COLUMN "item_revision" text;--> statement-breakpoint
ALTER TABLE "embeddings" ADD COLUMN "parent_title" text;--> statement-breakpoint
ALTER TABLE "embeddings" ADD COLUMN "embedded_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "duplicate_scans" ADD CONSTRAINT "duplicate_scans_item_id_work_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."work_items"("id") ON DELETE cascade ON UPDATE no action;