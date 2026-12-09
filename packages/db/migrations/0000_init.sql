-- pgvector isn't a trusted extension, so only a superuser can create it. IF NOT EXISTS
-- lets this pass for a normal user when it already exists. See docs/notes/pgvector.md.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "applied_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"draft_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"system" text NOT NULL,
	"item_id" text NOT NULL,
	"op" jsonb NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"response" jsonb
);
--> statement-breakpoint
CREATE TABLE "boards" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	"config" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"author" text NOT NULL,
	"thread_id" text,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"author" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"op" jsonb NOT NULL,
	"base_revision" text,
	"state" text DEFAULT 'open' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"error" text,
	"applied_change_id" text
);
--> statement-breakpoint
CREATE TABLE "duplicate_candidates" (
	"pair_id" text PRIMARY KEY NOT NULL,
	"a_id" text NOT NULL,
	"b_id" text NOT NULL,
	"score" double precision NOT NULL,
	"verdict" text,
	"reason" text,
	"method" text NOT NULL,
	"model" text,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decision" text
);
--> statement-breakpoint
CREATE TABLE "embeddings" (
	"item_id" text NOT NULL,
	"model" text NOT NULL,
	"text_hash" text NOT NULL,
	"vector" vector(1024) NOT NULL,
	CONSTRAINT "embeddings_item_id_model_pk" PRIMARY KEY("item_id","model")
);
--> statement-breakpoint
CREATE TABLE "local_links" (
	"id" text PRIMARY KEY NOT NULL,
	"from_id" text NOT NULL,
	"to_id" text NOT NULL,
	"type" text NOT NULL,
	"source_system" text NOT NULL,
	"raw_type" text NOT NULL,
	"link_id" text,
	"comment" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "local_links_source_system_check" CHECK ("local_links"."source_system" = 'app')
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"jira_account_id" text,
	"ado_unique_name" text
);
--> statement-breakpoint
CREATE TABLE "placements" (
	"item_id" text NOT NULL,
	"board_id" text NOT NULL,
	"column" text NOT NULL,
	"lane" text,
	"done_half" boolean,
	CONSTRAINT "placements_item_id_board_id_pk" PRIMARY KEY("item_id","board_id")
);
--> statement-breakpoint
CREATE TABLE "relations" (
	"id" text PRIMARY KEY NOT NULL,
	"from_id" text NOT NULL,
	"to_id" text NOT NULL,
	"type" text NOT NULL,
	"source_system" text NOT NULL,
	"raw_type" text NOT NULL,
	"link_id" text,
	"comment" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rewinds" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scope" text NOT NULL,
	"target_id" text NOT NULL,
	"draft_ids" text[] NOT NULL,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "saved_views" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"spec" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sprints" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	"start" timestamp with time zone,
	"end" timestamp with time zone,
	"state" text
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"source" text NOT NULL,
	"project" text NOT NULL,
	"cursor" text,
	"last_poll_at" timestamp with time zone,
	"last_full_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "sync_state_source_project_pk" PRIMARY KEY("source","project")
);
--> statement-breakpoint
CREATE TABLE "work_item_versions" (
	"item_id" text NOT NULL,
	"revision" text NOT NULL,
	"data" jsonb NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone,
	CONSTRAINT "work_item_versions_item_id_revision_pk" PRIMARY KEY("item_id","revision")
);
--> statement-breakpoint
CREATE TABLE "work_items" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"project" text NOT NULL,
	"external_id" text NOT NULL,
	"url" text NOT NULL,
	"kind" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"state" text NOT NULL,
	"parent_id" text,
	"assignee_id" text,
	"priority" smallint,
	"sprint_id" text,
	"rank" text,
	"labels" text[] DEFAULT '{}'::text[] NOT NULL,
	"points" double precision,
	"remaining_hours" double precision,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"revision" text NOT NULL,
	"raw" jsonb,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', "title"), 'A') || setweight(to_tsvector('english', coalesce("description", '')), 'B')) STORED
);
--> statement-breakpoint
ALTER TABLE "applied_changes" ADD CONSTRAINT "applied_changes_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_batch_id_draft_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."draft_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embeddings" ADD CONSTRAINT "embeddings_item_id_work_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."work_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_item_id_work_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."work_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item_versions" ADD CONSTRAINT "work_item_versions_item_id_work_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."work_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applied_changes_draft_idx" ON "applied_changes" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "applied_changes_item_idx" ON "applied_changes" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "drafts_state_active_idx" ON "drafts" USING btree ("state","active");--> statement-breakpoint
CREATE INDEX "drafts_batch_idx" ON "drafts" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "duplicate_candidates_a_idx" ON "duplicate_candidates" USING btree ("a_id");--> statement-breakpoint
CREATE INDEX "duplicate_candidates_b_idx" ON "duplicate_candidates" USING btree ("b_id");--> statement-breakpoint
CREATE INDEX "embeddings_vector_idx" ON "embeddings" USING hnsw ("vector" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "local_links_from_idx" ON "local_links" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "local_links_to_idx" ON "local_links" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "relations_from_idx" ON "relations" USING btree ("from_id");--> statement-breakpoint
CREATE INDEX "relations_to_idx" ON "relations" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "work_items_search_idx" ON "work_items" USING gin ("search");--> statement-breakpoint
CREATE INDEX "work_items_source_project_idx" ON "work_items" USING btree ("source","project");--> statement-breakpoint
CREATE INDEX "work_items_parent_idx" ON "work_items" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "work_items_assignee_idx" ON "work_items" USING btree ("assignee_id");--> statement-breakpoint
CREATE INDEX "work_items_sprint_idx" ON "work_items" USING btree ("sprint_id");--> statement-breakpoint
CREATE INDEX "work_items_status_idx" ON "work_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "work_items_updated_idx" ON "work_items" USING btree ("updated_at");