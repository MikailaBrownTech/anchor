CREATE TABLE "providers" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" integer NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'Treatment intake' NOT NULL,
	"place" text NOT NULL,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "providers_org_name_idx" ON "providers" USING btree ("org_id","name");
--> statement-breakpoint
ALTER TABLE "providers" ENABLE ROW LEVEL SECURITY;
