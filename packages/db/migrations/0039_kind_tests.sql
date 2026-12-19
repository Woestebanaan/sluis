CREATE TABLE "kind_tests" (
	"kind" text NOT NULL,
	"context" text NOT NULL,
	"server" text NOT NULL,
	"network" text NOT NULL,
	"tried" jsonb NOT NULL,
	"held" boolean,
	"said" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "kind_tests_kind_context_server_pk" PRIMARY KEY("kind","context","server")
);
