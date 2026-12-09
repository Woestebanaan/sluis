ALTER TABLE "duplicate_candidates" ADD COLUMN "similarity" double precision;--> statement-breakpoint
ALTER TABLE "duplicate_candidates" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "duplicate_candidates" ADD COLUMN "status" text DEFAULT 'candidate' NOT NULL;--> statement-breakpoint
ALTER TABLE "duplicate_candidates" ADD COLUMN "confidence" double precision;--> statement-breakpoint
ALTER TABLE "duplicate_candidates" ADD COLUMN "pair_hash" text;--> statement-breakpoint
ALTER TABLE "duplicate_candidates" ADD COLUMN "judged_at" timestamp with time zone;