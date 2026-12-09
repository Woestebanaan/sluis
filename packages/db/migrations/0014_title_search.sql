-- Words inside titles, so "northgate" finds "NorthGateDock" (titleMatch in src/query.ts).
-- pg_trgm is a trusted extension (PostgreSQL 13 and later): the database's owner can create it,
-- unlike pgvector, so the migrations' normal role does. Only adds an extension and an index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "work_items_title_trgm_idx" ON "work_items" USING gin ("title" gin_trgm_ops);
