CREATE TABLE "cluster_networks" (
	"context" text NOT NULL,
	"server" text NOT NULL,
	"held" boolean,
	"said" text,
	"by" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_networks_context_server_pk" PRIMARY KEY("context","server")
);
