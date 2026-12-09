-- PLAN.md M20. Planning dates as calendar days. Only the columns: the next full sync fills them
-- (snapshot rows are the sync's to write), and the index comes with the query that needs it.
ALTER TABLE "work_items" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "end_date" date;