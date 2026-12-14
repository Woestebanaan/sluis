-- When each item was last scanned for duplicates, by its own scan or the scan of every open item
-- (PLAN.md section 13), so its details say so also when the scan found nothing. Adds one table;
-- nothing that's there changes. Items scanned before it say "Not scanned yet" until they're scanned again.
CREATE TABLE "item_scans" (
	"item_id" text PRIMARY KEY NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL,
	"found" integer NOT NULL
);
