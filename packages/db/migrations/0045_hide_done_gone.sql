-- "Hide done" left the graph on 2026-11-16, and nothing has asked the tree for it since: the
-- done_above flag it needed goes. The tree is placed as before, without
-- it, and a change of status moves the tree only when it removes an item or brings one back: an
-- epic that's set to done no longer has everything under it placed again.
CREATE OR REPLACE FUNCTION work_items_tree_refresh(roots text[]) RETURNS void LANGUAGE plpgsql AS $$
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
  CREATE TEMP TABLE IF NOT EXISTS work_items_tree_placed (id text PRIMARY KEY, tree_parent text, path text[] NOT NULL, top_id text) ON COMMIT DROP;
  TRUNCATE work_items_tree_sub, work_items_tree_placed;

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
  INSERT INTO work_items_tree_placed (id, tree_parent, path, top_id)
  WITH RECURSIVE place(id, tree_parent, path, top_id, depth) AS (
    SELECT w.id,
      CASE WHEN p.id IS NOT NULL THEN p.id
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN 'group:' || w.source || ':' || w.kind END,
      CASE WHEN p.id IS NOT NULL THEN p.path || p.id
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN ARRAY['group:' || w.source || ':' || w.kind]
           ELSE '{}'::text[] END,
      CASE WHEN p.id IS NOT NULL THEN coalesce(p.top_id, p.id)
           WHEN w.parent_id IS NULL AND w.kind <> 'epic' THEN 'group:' || w.source || ':' || w.kind
           ELSE w.id END,
      0
    FROM work_items_tree_sub s
    JOIN work_items w ON w.id = s.id AND w.status <> 'removed'
    LEFT JOIN work_items p ON p.id = w.parent_id AND p.id <> w.id AND p.status <> 'removed'
    WHERE p.id IS NULL OR NOT EXISTS (SELECT 1 FROM work_items_tree_sub x WHERE x.id = p.id)
    UNION ALL
    SELECT c.id, pl.id, pl.path || pl.id, pl.top_id, pl.depth + 1
    FROM place pl
    JOIN work_items c ON c.parent_id = pl.id AND c.id <> pl.id AND c.status <> 'removed'
    WHERE pl.depth < 1000
  )
  SELECT id, tree_parent, path, top_id FROM place;

  -- What's left sits in a loop of parents, or under one. Cut each loop once and place below the cut.
  LOOP
    SELECT s.id INTO start_id
    FROM work_items_tree_sub s JOIN work_items w ON w.id = s.id AND w.status <> 'removed'
    WHERE NOT EXISTS (SELECT 1 FROM work_items_tree_placed pl WHERE pl.id = s.id)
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
    INSERT INTO work_items_tree_placed (id, tree_parent, path, top_id)
    WITH RECURSIVE place(id, tree_parent, path, top_id, depth) AS (
      SELECT w.id, NULL::text, '{}'::text[], w.id, 0 FROM work_items w WHERE w.id = cut_id
      UNION ALL
      SELECT c.id, pl.id, pl.path || pl.id, pl.top_id, pl.depth + 1
      FROM place pl
      JOIN work_items c ON c.parent_id = pl.id AND c.id <> pl.id AND c.id <> cut_id AND c.status <> 'removed'
      WHERE pl.depth < 1000 AND NOT EXISTS (SELECT 1 FROM work_items_tree_placed x WHERE x.id = c.id)
    )
    SELECT id, tree_parent, path, top_id FROM place
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  UPDATE work_items w
  SET tree_parent = pl.tree_parent, path = pl.path, top_id = pl.top_id
  FROM work_items_tree_placed pl
  WHERE w.id = pl.id
    AND (w.tree_parent IS DISTINCT FROM pl.tree_parent OR w.path IS DISTINCT FROM pl.path
      OR w.top_id IS DISTINCT FROM pl.top_id);

  UPDATE work_items w
  SET tree_parent = NULL, path = '{}', top_id = NULL
  FROM work_items_tree_sub s
  WHERE w.id = s.id AND w.status = 'removed'
    AND (w.tree_parent IS NOT NULL OR w.path <> '{}' OR w.top_id IS NOT NULL);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION work_items_tree_after_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  PERFORM work_items_tree_refresh(ARRAY(
    SELECT n.id FROM new_rows n JOIN old_rows o ON o.id = n.id
    WHERE n.parent_id IS DISTINCT FROM o.parent_id OR (n.status = 'removed') IS DISTINCT FROM (o.status = 'removed')
      OR n.kind IS DISTINCT FROM o.kind OR n.source IS DISTINCT FROM o.source));
  RETURN NULL;
END
$$;
--> statement-breakpoint
ALTER TABLE "work_items" DROP COLUMN "done_above";
