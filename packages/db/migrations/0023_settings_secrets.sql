-- The connections and the models move to the settings page (PLAN.md milestone 24). What isn't
-- secret goes in app_settings; the tokens and the chat model's key go here, each sealed with a key
-- that isn't in the database. A new, empty table: nothing existing changes.
CREATE TABLE "app_secrets" (
	"name" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"nonce" text NOT NULL,
	"sealed" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
