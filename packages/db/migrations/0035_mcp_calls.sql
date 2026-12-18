-- The calls the agents made to an MCP server I added (PLAN.md M32, "And a call is kept"): what
-- was sent and how it went, never what came back. Adds one table and its index; nothing that's
-- there changes.
CREATE TABLE "mcp_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"server" text NOT NULL,
	"tool" text NOT NULL,
	"by" text NOT NULL,
	"thread_id" text,
	"item_id" text,
	"field" text,
	"sent" text NOT NULL,
	"ms" integer NOT NULL,
	"answer_chars" integer,
	"problem" text
);
--> statement-breakpoint
CREATE INDEX "mcp_calls_at_idx" ON "mcp_calls" USING btree ("at");