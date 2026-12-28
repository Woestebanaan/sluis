-- A person's accounts as rows of their own, by connection (PLAN.md M40, "Several connections of
-- one tool"): what each connection knows them by, in place of a column for each tool. The
-- accounts there are go to the connection named after their tool, which is the one that read
-- them until now; a sync writes each connection's own from then on.
CREATE TABLE "person_accounts" (
	"person_id" text NOT NULL,
	"connection" text NOT NULL,
	"source" text NOT NULL,
	"account" text NOT NULL,
	CONSTRAINT "person_accounts_person_id_connection_pk" PRIMARY KEY("person_id","connection")
);
--> statement-breakpoint
ALTER TABLE "person_accounts" ADD CONSTRAINT "person_accounts_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "person_accounts" ("person_id", "connection", "source", "account")
  SELECT "id", 'jira', 'jira', "jira_account_id" FROM "people" WHERE "jira_account_id" IS NOT NULL
  UNION ALL
  SELECT "id", 'azureDevOps', 'azure-devops', "ado_unique_name" FROM "people" WHERE "ado_unique_name" IS NOT NULL
  UNION ALL
  SELECT "id", 'github', 'github', "github_login" FROM "people" WHERE "github_login" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "people" DROP COLUMN "jira_account_id";--> statement-breakpoint
ALTER TABLE "people" DROP COLUMN "ado_unique_name";--> statement-breakpoint
ALTER TABLE "people" DROP COLUMN "github_login";