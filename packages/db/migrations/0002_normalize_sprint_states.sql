-- One set of sprint states for both tools: closed, active, future. Azure DevOps says past and current.
UPDATE "sprints" SET "state" = 'closed' WHERE lower("state") = 'past';
--> statement-breakpoint
UPDATE "sprints" SET "state" = 'active' WHERE lower("state") = 'current';
--> statement-breakpoint
UPDATE "sprints" SET "state" = lower("state") WHERE lower("state") IN ('closed', 'active', 'future');
--> statement-breakpoint
UPDATE "sprints" SET "state" = NULL WHERE "state" NOT IN ('closed', 'active', 'future');
