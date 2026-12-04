ALTER TYPE "public"."person_status" ADD VALUE 'closed';--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "closed_by_id" integer;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "close_reason" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "close_note" text;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_closed_by_id_staff_id_fk" FOREIGN KEY ("closed_by_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;