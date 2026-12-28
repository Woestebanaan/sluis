-- The connection in the ids and in the tables (PLAN.md M40, "In the ids" and "In the database").
-- An item's, a sprint's, a board's and a field's id says its connection where the tool's own ids
-- are one site's: jira:SHOP-14 is jira:jira/SHOP-14 from here on, and ado:1207 is
-- ado:azureDevOps/1207, for the connection named after its tool, which is the only one there has
-- been. GitHub's ids are whole already and stay.
--
-- What the sync wrote is emptied whole and read again under the new ids, as a reset of the items
-- does (reset.ts): no row of a snapshot table is changed (CLAUDE.md, hard rule 4; my answer of
-- 2026-12-26, "Empty and read again"). sync_state goes with it, so every project is read in full
-- when sluis starts. The versions an item had before are gone with it: the tools can't give them
-- back. People stay: an email is the same person whichever id their items have.
TRUNCATE "work_items", "work_item_versions", "work_item_comments", "work_item_attachments", "relations", "placements", "embeddings", "sprints", "boards", "work_item_types", "tool_fields", "tags", "sync_state", "item_scans";--> statement-breakpoint
ALTER TABLE "sync_state" DROP CONSTRAINT "sync_state_source_project_pk";--> statement-breakpoint
ALTER TABLE "tags" DROP CONSTRAINT "tags_source_project_name_pk";--> statement-breakpoint
ALTER TABLE "tool_fields" DROP CONSTRAINT "tool_fields_source_project_type_field_id_pk";--> statement-breakpoint
ALTER TABLE "work_item_types" DROP CONSTRAINT "work_item_types_source_project_name_pk";--> statement-breakpoint
-- The columns first: the keys below are made of them.
ALTER TABLE "boards" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "tool_fields" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item_types" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "work_items" ADD COLUMN "connection" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_state" ADD CONSTRAINT "sync_state_connection_project_pk" PRIMARY KEY("connection","project");--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_connection_project_name_pk" PRIMARY KEY("connection","project","name");--> statement-breakpoint
ALTER TABLE "tool_fields" ADD CONSTRAINT "tool_fields_connection_project_type_field_id_pk" PRIMARY KEY("connection","project","type","field_id");--> statement-breakpoint
ALTER TABLE "work_item_types" ADD CONSTRAINT "work_item_types_connection_project_name_pk" PRIMARY KEY("connection","project","name");--> statement-breakpoint
CREATE INDEX "work_items_connection_project_idx" ON "work_items" USING btree ("connection","project");--> statement-breakpoint
-- What isn't the sync's keeps its rows, with the ids in them renamed: this app's own links, the
-- drafts, what I applied, the duplicates and what I decided about them, and what a terminal or an
-- MCP call was about. An address, a draft's new item and a GitHub id stay as they are.
CREATE FUNCTION sluis_0047_id(id text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN id LIKE 'jira:%' THEN 'jira:jira/' || substr(id, 6)
    WHEN id LIKE 'ado:%' THEN 'ado:azureDevOps/' || substr(id, 5)
    ELSE id
  END
$$;--> statement-breakpoint
-- A pair of items, "a~b": each of the two.
CREATE FUNCTION sluis_0047_ids(ids text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT string_agg(sluis_0047_id(part), '~' ORDER BY n) FROM unnest(string_to_array(ids, '~')) WITH ORDINALITY AS t(part, n)
$$;--> statement-breakpoint
-- The ids inside a draft's op, an applied change's before and after, and a terminal's item, by
-- the keys that hold one, and never "any text that starts with jira:", which a title may. jsonb
-- writes a key and its value as `"key": "value"`, and a quote inside a text as \", so a text that
-- only looks like a key isn't taken.
CREATE FUNCTION sluis_0047_json(doc jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  t text := doc::text;
  held text := '("(?:id|itemId|parentId|sprintId|beforeId|afterId|boardId|from|to|pairId)": ")';
BEGIN
  -- The value of a key that holds an id, and the second item of a pair.
  t := regexp_replace(t, held || 'jira:', '\1jira:jira/', 'g');
  t := regexp_replace(t, held || 'ado:', '\1ado:azureDevOps/', 'g');
  t := regexp_replace(t, '("pairId": "[^"]*~)jira:', '\1jira:jira/', 'g');
  t := regexp_replace(t, '("pairId": "[^"]*~)ado:', '\1ado:azureDevOps/', 'g');
  -- An item's own fields are kept by the field's key (jira:customfield_10016), and one's value can be an item.
  t := regexp_replace(t, '([{,] ?")jira:([^"\\]*": )', '\1jira:jira/\2', 'g');
  t := regexp_replace(t, '([{,] ?")ado:([^"\\]*": )', '\1ado:azureDevOps/\2', 'g');
  t := regexp_replace(t, '("(?:jira|ado):[^"\\]*": ")jira:', '\1jira:jira/', 'g');
  t := regexp_replace(t, '("(?:jira|ado):[^"\\]*": ")ado:', '\1ado:azureDevOps/', 'g');
  RETURN t::jsonb;
END
$$;--> statement-breakpoint
UPDATE "local_links" SET "id" = sluis_0047_id("from_id") || '|' || "type" || '|' || sluis_0047_id("to_id") || '|' || "source_system", "from_id" = sluis_0047_id("from_id"), "to_id" = sluis_0047_id("to_id");--> statement-breakpoint
UPDATE "duplicate_candidates" SET "pair_id" = sluis_0047_ids("pair_id"), "a_id" = sluis_0047_id("a_id"), "b_id" = sluis_0047_id("b_id");--> statement-breakpoint
UPDATE "drafts" SET "op" = sluis_0047_json("op");--> statement-breakpoint
UPDATE "applied_changes" SET "item_id" = sluis_0047_ids("item_id"), "op" = sluis_0047_json("op"), "before" = sluis_0047_json("before"), "after" = sluis_0047_json("after");--> statement-breakpoint
UPDATE "terminals" SET "item" = sluis_0047_json("item") WHERE "item" IS NOT NULL;--> statement-breakpoint
UPDATE "terminal_proposals" SET "item_id" = sluis_0047_id("item_id") WHERE "item_id" IS NOT NULL;--> statement-breakpoint
UPDATE "mcp_calls" SET "item_id" = sluis_0047_id("item_id") WHERE "item_id" IS NOT NULL;--> statement-breakpoint
DROP FUNCTION sluis_0047_json(jsonb);--> statement-breakpoint
DROP FUNCTION sluis_0047_ids(text);--> statement-breakpoint
DROP FUNCTION sluis_0047_id(text);
