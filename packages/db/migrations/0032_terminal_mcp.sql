-- The MCP servers sluis passes through to a terminal (PLAN.md M31): a column with none in it
-- for the terminals that are there. Nothing that's there changes.
ALTER TABLE "terminals" ADD COLUMN "mcp" jsonb DEFAULT '[]'::jsonb NOT NULL;
