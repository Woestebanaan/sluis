-- A terminal's MCP servers each with its tools that are on (PLAN.md M31): a list of servers
-- becomes a record of each to its tools. A terminal that had sluis's on had all eleven, as the
-- server offered them then; one that had none has none.
UPDATE "terminals" SET "mcp" = CASE WHEN "mcp" @> '["sluis"]'::jsonb THEN '{"sluis":["search_work_items","count_work_items","get_work_item","traverse","analyze_item","list_drafts","list_tags","propose_changes","propose_work_item","edit_draft","show_view"]}'::jsonb ELSE '{}'::jsonb END WHERE jsonb_typeof("mcp") = 'array';--> statement-breakpoint
ALTER TABLE "terminals" ALTER COLUMN "mcp" SET DEFAULT '{}'::jsonb;
