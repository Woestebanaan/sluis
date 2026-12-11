-- The settings are lines of settings.json in the data folder from here on (PLAN.md milestone 28).
-- A secret keeps the day it runs out itself, which the connection kept before.
ALTER TABLE "app_secrets" ADD COLUMN "expires_at" date;--> statement-breakpoint
-- What Settings kept in the database before isn't moved over (decided 2026-12-11: "remove the
-- existing data its ok to lose it"): the connections, AI, who I chose to be, the mapping, the
-- schedules and which notifications show are set again in Settings. The secrets stay, under the
-- names the settings name to start with, and so does what sluis found in the tools.
DELETE FROM "app_settings" WHERE "key" IN ('jira', 'azure-devops', 'ai', 'me', 'mapping', 'job-schedules', 'notifications');
