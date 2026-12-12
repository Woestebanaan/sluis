-- What I changed about each field's agent (PLAN.md M30): its task, whether it's on, and what it
-- keeps in mind. Nothing is put in: the title's and the description's memory are as sluis comes
-- with them while they have no row.
CREATE TABLE "field_memories" (
	"field" text PRIMARY KEY NOT NULL,
	"task" text,
	"switched_on" boolean DEFAULT true NOT NULL,
	"may_ask" boolean DEFAULT false NOT NULL,
	"entries" jsonb NOT NULL,
	"changed_by" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL
);
