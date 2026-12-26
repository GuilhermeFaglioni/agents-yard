CREATE TABLE "agent_goals" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_goals_text_length_check" CHECK (length(trim("agent_goals"."text")) between 1 and 500),
	CONSTRAINT "agent_goals_status_check" CHECK ("agent_goals"."status" in ('active', 'done'))
);
--> statement-breakpoint
ALTER TABLE "agent_goals" ADD CONSTRAINT "agent_goals_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_goals" ADD CONSTRAINT "agent_goals_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_goals_org_agent_created_idx" ON "agent_goals" USING btree ("org_id","agent_id","created_at");
