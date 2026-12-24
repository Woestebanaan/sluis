-- Two columns the sync filled and nothing read (traced 2026-12-23): placements.done_half, the half of
-- an Azure DevOps split column a card is in, which no view shows and no move reads (a move sets the
-- board's own done field, from the board's columns), and work_item_versions.valid_to, when a version
-- ended, which is the next version's valid_from. Only the columns go: no row of a snapshot table is
-- written (CLAUDE.md, hard rule 4).
ALTER TABLE "placements" DROP COLUMN "done_half";--> statement-breakpoint
ALTER TABLE "work_item_versions" DROP COLUMN "valid_to";