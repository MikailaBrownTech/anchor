ALTER TABLE "appointments" ADD COLUMN "kind" text DEFAULT 'treatment' NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "slot_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "slot_capacity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "slot_lead_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "chat_state" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "chat_data" jsonb;