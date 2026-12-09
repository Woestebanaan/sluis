ALTER TABLE "work_items" ADD COLUMN "board_id" text;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "board_column" text;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "board_lane" text;--> statement-breakpoint
-- Each item's card on the board, stored with the item (PLAN.md milestone 11,
-- docs/notes/board-list-scale.md): its first placement by board (source, name, id), the one
-- buildBoard in packages/core picks when an item sits on several boards. Every placement of an
-- item that matches a view counts, so the choice doesn't depend on filters and can be stored.
-- Statement-level triggers keep it for every write to placements and every rename of a board,
-- so placements.rebuild, the re-sync after an apply, the seeds and the tests need no code of their own.
CREATE FUNCTION work_items_card_refresh(ids text[]) RETURNS void LANGUAGE sql AS $$
  UPDATE work_items w
  SET board_id = c.board_id, board_column = c.board_column, board_lane = c.board_lane
  FROM (
    SELECT DISTINCT ON (i.id) i.id, p.board_id, p."column" AS board_column, p.lane AS board_lane
    FROM unnest(ids) AS i(id)
    LEFT JOIN placements p ON p.item_id = i.id
    LEFT JOIN boards b ON b.id = p.board_id
    ORDER BY i.id, b.source, b.name, b.id
  ) c
  WHERE w.id = c.id
    AND (w.board_id, w.board_column, w.board_lane) IS DISTINCT FROM (c.board_id, c.board_column, c.board_lane)
$$;--> statement-breakpoint
CREATE FUNCTION placements_card_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM work_items_card_refresh(ARRAY(SELECT DISTINCT item_id FROM new_rows));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM work_items_card_refresh(ARRAY(SELECT DISTINCT item_id FROM old_rows));
  ELSE
    PERFORM work_items_card_refresh(ARRAY(SELECT item_id FROM new_rows UNION SELECT item_id FROM old_rows));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER placements_card_insert AFTER INSERT ON placements REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION placements_card_refresh();--> statement-breakpoint
CREATE TRIGGER placements_card_update AFTER UPDATE ON placements REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION placements_card_refresh();--> statement-breakpoint
CREATE TRIGGER placements_card_delete AFTER DELETE ON placements REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION placements_card_refresh();--> statement-breakpoint
-- A renamed board can change which board comes first for the items on it. A deleted board's
-- placements go with it, through the placements trigger.
CREATE FUNCTION boards_card_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM work_items_card_refresh(ARRAY(
    SELECT DISTINCT p.item_id FROM placements p
    JOIN new_rows n ON n.id = p.board_id
    JOIN old_rows o ON o.id = n.id
    WHERE (o.source, o.name) IS DISTINCT FROM (n.source, n.name)));
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER boards_card_update AFTER UPDATE ON boards REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION boards_card_refresh();--> statement-breakpoint
-- Fill it once for what's there, before the indexes, so they're built in one go.
UPDATE work_items w
SET board_id = c.board_id, board_column = c.board_column, board_lane = c.board_lane
FROM (
  SELECT DISTINCT ON (p.item_id) p.item_id, p.board_id, p."column" AS board_column, p.lane AS board_lane
  FROM placements p JOIN boards b ON b.id = p.board_id
  ORDER BY p.item_id, b.source, b.name, b.id
) c
WHERE w.id = c.item_id;--> statement-breakpoint
CREATE INDEX "placements_board_idx" ON "placements" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "work_items_card_idx" ON "work_items" USING btree ("board_id","board_column",("source" = 'azure-devops'),("rank_key" COLLATE "C"),coalesce("priority", 5),("title" COLLATE "C"),("id" COLLATE "C")) WHERE "work_items"."status" <> 'removed' AND "work_items"."board_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "work_items_card_parent_idx" ON "work_items" USING btree ("tree_parent","board_id","board_column") WHERE "work_items"."status" <> 'removed' AND "work_items"."board_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "work_items_card_assignee_idx" ON "work_items" USING btree ("assignee_id","board_id","board_column") WHERE "work_items"."status" <> 'removed' AND "work_items"."board_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "work_items_unplaced_idx" ON "work_items" USING btree ("kind") WHERE "work_items"."status" <> 'removed' AND "work_items"."board_id" IS NULL;--> statement-breakpoint
CREATE INDEX "work_items_title_sort_idx" ON "work_items" USING btree ((lower("title") COLLATE "C")) WHERE "work_items"."status" <> 'removed';--> statement-breakpoint
CREATE INDEX "work_items_created_idx" ON "work_items" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "work_items_parent_updated_idx" ON "work_items" USING btree ("parent_id","updated_at") WHERE "work_items"."status" <> 'removed';--> statement-breakpoint
-- A sync can change many items at once. Vacuum sooner than the default 20% of the table, so the
-- board's and list's counts keep reading the indexes alone instead of visiting changed rows.
ALTER TABLE "work_items" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);--> statement-breakpoint
ALTER TABLE "placements" SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.02);
