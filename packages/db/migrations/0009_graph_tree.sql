ALTER TABLE "work_items" ADD COLUMN "rank_key" text GENERATED ALWAYS AS (coalesce(CASE WHEN "rank" ~ '^[0-9]{1,20}([.][0-9]+)?$' THEN lpad(split_part("rank", '.', 1), 20, '0') || '.' || split_part("rank", '.', 2) ELSE "rank" END, '~')) STORED;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "tree_parent" text;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "path" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "top_id" text;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "done_above" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "work_items_tree_idx" ON "work_items" USING btree ("tree_parent",("source" = 'azure-devops'),("rank_key" COLLATE "C"),coalesce("priority", 5),("title" COLLATE "C"),("id" COLLATE "C"),"status","type") WHERE "work_items"."status" <> 'removed';--> statement-breakpoint
CREATE INDEX "work_items_path_idx" ON "work_items" USING gin ("path");--> statement-breakpoint
CREATE INDEX "work_items_external_id_idx" ON "work_items" USING btree (lower("external_id"));--> statement-breakpoint
-- The graph's tree, stored with each item (PLAN.md milestone 9, docs/notes/graph-scale.md).
-- work_items_tree_refresh(ids) places the given items and everything under them by parent_id:
-- the same tree as buildTree in packages/core. An item's tree parent is its parent when that is
-- stored and not removed; without a parent, an item that isn't an epic sits in its tool's group
-- for its kind ("group:jira:bug"); anything else is a top-level card. A loop of parents is cut
-- at the item with the lowest id in the loop, which becomes a top-level card. Removed items are
-- outside the tree. Items outside the given subtrees keep their places, so each placement starts
-- from a stored parent's own path.
CREATE FUNCTION work_items_tree_refresh(roots text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  start_id text;
  cur text;
  seen text[];
  cut_id text;
BEGIN
  IF roots IS NULL OR cardinality(roots) = 0 THEN
    RETURN;
  END IF;
  CREATE TEMP TABLE IF NOT EXISTS work_items_tree_sub (id text PRIMARY KEY) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS work_items_tree_place (id text PRIMARY KEY, tree_parent text, path text[] NOT NULL, top_id text, done_above boolean NOT NULL) ON COMMIT DROP;
  TRUNCATE work_items_tree_sub, work_items_tree_place;

  -- The roots and everything under them. UNION stops at a loop of parents.
  INSERT INTO work_items_tree_sub
  WITH RECURSIVE sub(id) AS (
    SELECT w.id FROM work_items w WHERE w.id = ANY (roots)
    UNION
    SELECT c.id FROM work_items c JOIN sub ON c.parent_id = sub.id
  )
  SELECT id FROM sub;
  ANALYZE work_items_tree_sub;

  -- Top down from the items whose place doesn't depend on another item in the set.
  INSERT INTO work_items_tree_place (id, tree_parent, path, top_id, done_above)
  WITH RECURSIVE place(id, tree_parent, path, top_id, done_above, status, depth) AS (
    SELECT w.id,
      CASE WHEN p.id IS NOT NULL THEN p.id
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN 'group:' || w.source || ':' || w.kind END,
      CASE WHEN p.id IS NOT NULL THEN p.path || p.id
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN ARRAY['group:' || w.source || ':' || w.kind]
           ELSE '{}'::text[] END,
      CASE WHEN p.id IS NOT NULL THEN coalesce(p.top_id, p.id)
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN 'group:' || w.source || ':' || w.kind
           ELSE w.id END,
      CASE WHEN p.id IS NOT NULL THEN p.done_above OR p.status = 'done' ELSE false END,
      w.status,
      0
    FROM work_items_tree_sub s
    JOIN work_items w ON w.id = s.id AND w.status <> 'removed'
    LEFT JOIN work_items p ON p.id = w.parent_id AND p.id <> w.id AND p.status <> 'removed'
    WHERE p.id IS NULL OR NOT EXISTS (SELECT 1 FROM work_items_tree_sub x WHERE x.id = p.id)
    UNION ALL
    SELECT c.id, pl.id, pl.path || pl.id, pl.top_id, pl.done_above OR pl.status = 'done', c.status, pl.depth + 1
    FROM place pl
    JOIN work_items c ON c.parent_id = pl.id AND c.id <> pl.id AND c.status <> 'removed'
    WHERE pl.depth < 1000
  )
  SELECT id, tree_parent, path, top_id, done_above FROM place;

  -- What's left sits in a loop of parents, or under one. Cut each loop once and place below the cut.
  LOOP
    SELECT s.id INTO start_id
    FROM work_items_tree_sub s JOIN work_items w ON w.id = s.id AND w.status <> 'removed'
    WHERE NOT EXISTS (SELECT 1 FROM work_items_tree_place pl WHERE pl.id = s.id)
    ORDER BY s.id LIMIT 1;
    EXIT WHEN start_id IS NULL;
    seen := ARRAY[start_id];
    cur := start_id;
    LOOP
      SELECT w.parent_id INTO cur FROM work_items w WHERE w.id = cur;
      EXIT WHEN cur IS NULL OR cur = ANY (seen);
      seen := seen || cur;
    END LOOP;
    cut_id := CASE WHEN cur IS NULL THEN start_id ELSE (SELECT min(x) FROM unnest(seen[array_position(seen, cur):]) AS x) END;
    INSERT INTO work_items_tree_place (id, tree_parent, path, top_id, done_above)
    WITH RECURSIVE place(id, tree_parent, path, top_id, done_above, status, depth) AS (
      SELECT w.id, NULL::text, '{}'::text[], w.id, false, w.status, 0 FROM work_items w WHERE w.id = cut_id
      UNION ALL
      SELECT c.id, pl.id, pl.path || pl.id, pl.top_id, pl.done_above OR pl.status = 'done', c.status, pl.depth + 1
      FROM place pl
      JOIN work_items c ON c.parent_id = pl.id AND c.id <> pl.id AND c.id <> cut_id AND c.status <> 'removed'
      WHERE pl.depth < 1000 AND NOT EXISTS (SELECT 1 FROM work_items_tree_place x WHERE x.id = c.id)
    )
    SELECT id, tree_parent, path, top_id, done_above FROM place
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  UPDATE work_items w
  SET tree_parent = pl.tree_parent, path = pl.path, top_id = pl.top_id, done_above = pl.done_above
  FROM work_items_tree_place pl
  WHERE w.id = pl.id
    AND (w.tree_parent IS DISTINCT FROM pl.tree_parent OR w.path IS DISTINCT FROM pl.path
      OR w.top_id IS DISTINCT FROM pl.top_id OR w.done_above IS DISTINCT FROM pl.done_above);

  UPDATE work_items w
  SET tree_parent = NULL, path = '{}', top_id = NULL, done_above = false
  FROM work_items_tree_sub s
  WHERE w.id = s.id AND w.status = 'removed'
    AND (w.tree_parent IS NOT NULL OR w.path <> '{}' OR w.top_id IS NOT NULL OR w.done_above);
END
$$;
--> statement-breakpoint
-- New items, and the subtrees that hang under them.
CREATE FUNCTION work_items_tree_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  PERFORM work_items_tree_refresh(ARRAY(SELECT id FROM new_rows));
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- Items whose parent, status, kind or tool changed, with their subtrees. The refresh's own
-- update fires this too, one level down, and stops at the depth check.
CREATE FUNCTION work_items_tree_after_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  PERFORM work_items_tree_refresh(ARRAY(
    SELECT n.id FROM new_rows n JOIN old_rows o ON o.id = n.id
    WHERE n.parent_id IS DISTINCT FROM o.parent_id OR n.status IS DISTINCT FROM o.status
      OR n.kind IS DISTINCT FROM o.kind OR n.source IS DISTINCT FROM o.source));
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- Children of deleted items lose their stored parent.
CREATE FUNCTION work_items_tree_after_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  PERFORM work_items_tree_refresh(ARRAY(SELECT c.id FROM work_items c JOIN old_rows o ON c.parent_id = o.id));
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER work_items_tree_insert AFTER INSERT ON work_items REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION work_items_tree_after_insert();
--> statement-breakpoint
CREATE TRIGGER work_items_tree_update AFTER UPDATE ON work_items REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION work_items_tree_after_update();
--> statement-breakpoint
CREATE TRIGGER work_items_tree_delete AFTER DELETE ON work_items REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION work_items_tree_after_delete();
--> statement-breakpoint
-- Every item once.
SELECT work_items_tree_refresh(ARRAY(SELECT id FROM work_items));
