ALTER TABLE "people" ADD COLUMN "check_ins_sent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "last_check_in_at" timestamp with time zone;