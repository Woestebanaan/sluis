-- The tools' swimlanes are gone: the board's lanes group cards by tool, project, assignee, parent
-- or priority, and nothing reads or writes a swimlane any more. Each item's stored card keeps its
-- board and column (migration 0010), so the function its triggers call stops copying the lane first.
CREATE OR REPLACE FUNCTION work_items_card_refresh(ids text[]) RETURNS void LANGUAGE sql AS $$
  UPDATE work_items w
  SET board_id = c.board_id, board_column = c.board_column
  FROM (
    SELECT DISTINCT ON (i.id) i.id, p.board_id, p."column" AS board_column
    FROM unnest(ids) AS i(id)
    LEFT JOIN placements p ON p.item_id = i.id
    LEFT JOIN boards b ON b.id = p.board_id
    ORDER BY i.id, b.source, b.name, b.id
  ) c
  WHERE w.id = c.id
    AND (w.board_id, w.board_column) IS DISTINCT FROM (c.board_id, c.board_column)
$$;--> statement-breakpoint
ALTER TABLE "placements" DROP COLUMN "lane";--> statement-breakpoint
ALTER TABLE "work_items" DROP COLUMN "board_lane";--> statement-breakpoint
-- Stored boards, drafts and changes lose their swimlanes too, so they read the way they're written
-- now: a move draft's schema refuses a lane, and Revert reads `before`.
UPDATE "boards" SET "config" = ("config" - 'lanes') #- '{fields,row}' WHERE "config" ? 'lanes' OR "config" -> 'fields' ? 'row';--> statement-breakpoint
UPDATE "drafts" SET "op" = "op" - 'lane' WHERE "op" ? 'lane';--> statement-breakpoint
UPDATE "applied_changes" SET "op" = "op" - 'lane' WHERE "op" ? 'lane';--> statement-breakpoint
UPDATE "applied_changes" SET "before" = "before" #- '{placement,lane}' WHERE "before" -> 'placement' ? 'lane';--> statement-breakpoint
UPDATE "applied_changes" SET "after" = "after" #- '{placement,lane}' WHERE "after" -> 'placement' ? 'lane';
