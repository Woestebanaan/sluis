ALTER TABLE "saved_views" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "saved_views" CASCADE;--> statement-breakpoint
DROP INDEX "drafts_state_active_idx";--> statement-breakpoint
CREATE INDEX "drafts_state_idx" ON "drafts" USING btree ("state");--> statement-breakpoint
ALTER TABLE "drafts" DROP COLUMN "active";