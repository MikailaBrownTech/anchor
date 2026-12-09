CREATE TABLE "bulletin_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" integer NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"area" text DEFAULT 'Anywhere' NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"place" text,
	"hours" text,
	"phone" text,
	"url" text,
	"expires_on" date,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bulletin_items" ADD CONSTRAINT "bulletin_items_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bulletin_items" ADD CONSTRAINT "bulletin_items_created_by_staff_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bulletin_items_org_idx" ON "bulletin_items" USING btree ("org_id","removed_at");--> statement-breakpoint
ALTER TABLE "bulletin_items" ENABLE ROW LEVEL SECURITY;
