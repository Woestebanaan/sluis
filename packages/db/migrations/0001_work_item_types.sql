CREATE TABLE "work_item_types" (
	"source" text NOT NULL,
	"project" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"states" jsonb NOT NULL,
	CONSTRAINT "work_item_types_source_project_name_pk" PRIMARY KEY("source","project","name")
);
