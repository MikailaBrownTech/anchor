CREATE TABLE "suppressed_numbers" (
	"phone_hash" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "released_on" date;--> statement-breakpoint
ALTER TABLE "suppressed_numbers" ENABLE ROW LEVEL SECURITY;
