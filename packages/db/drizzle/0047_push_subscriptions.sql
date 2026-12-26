CREATE TABLE "push_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"member_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"locale" text DEFAULT 'pt-BR' NOT NULL,
	"notify_approval" boolean DEFAULT true NOT NULL,
	"notify_blocked" boolean DEFAULT true NOT NULL,
	"notify_done" boolean DEFAULT true NOT NULL,
	"show_preview" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint"),
	CONSTRAINT "push_subscriptions_locale_check" CHECK ("push_subscriptions"."locale" in ('pt-BR', 'en-US'))
);
--> statement-breakpoint
CREATE TABLE "push_dispatches" (
	"key" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_member_org_fk" FOREIGN KEY ("member_id","org_id") REFERENCES "public"."members"("id","org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_subscriptions_member_index" ON "push_subscriptions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "push_dispatches_created_at_index" ON "push_dispatches" USING btree ("created_at");
