-- Duplicate detection rebuilt as a scan of one item on request (milestone 7, 2026-11-14): no
-- background search, so no record of what it searched (duplicate_scans) and no daily judge budget
-- (judged_on_request and the judge's two indexes); exact search, so no vector index. Nothing kept
-- in these is needed: pairs, verdicts and decisions stay in duplicate_candidates.
DROP TABLE IF EXISTS "duplicate_scans" CASCADE;--> statement-breakpoint
DROP INDEX IF EXISTS "duplicate_candidates_judged_at_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "duplicate_candidates_to_judge_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "embeddings_vector_idx";--> statement-breakpoint
ALTER TABLE "duplicate_candidates" DROP COLUMN "judged_on_request";