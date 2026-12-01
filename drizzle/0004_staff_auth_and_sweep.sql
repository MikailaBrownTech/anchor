ALTER TABLE "appointments" ADD COLUMN "swept_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "swept_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "auth_user_id" text;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_auth_user_id_unique" UNIQUE("auth_user_id");