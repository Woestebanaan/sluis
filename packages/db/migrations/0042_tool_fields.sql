CREATE TABLE "tool_fields" (
	"source" text NOT NULL,
	"project" text NOT NULL,
	"type" text NOT NULL,
	"field_id" text NOT NULL,
	"name" text NOT NULL,
	"field_type" text NOT NULL,
	"tool_type" text NOT NULL,
	"options" jsonb,
	"writable" boolean NOT NULL,
	"required" boolean NOT NULL,
	CONSTRAINT "tool_fields_source_project_type_field_id_pk" PRIMARY KEY("source","project","type","field_id")
);
