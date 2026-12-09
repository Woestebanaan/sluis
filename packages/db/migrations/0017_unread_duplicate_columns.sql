-- Three columns every scan wrote and nothing read (2026-11-15): which model judged a pair is
-- already part of pair_hash.
ALTER TABLE "duplicate_candidates" DROP COLUMN "method";--> statement-breakpoint
ALTER TABLE "duplicate_candidates" DROP COLUMN "model";--> statement-breakpoint
ALTER TABLE "duplicate_candidates" DROP COLUMN "judged_at";