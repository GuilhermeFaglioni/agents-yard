ALTER TABLE "agents" ADD COLUMN "budget_mode" text DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "budget_fallback_model" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "run_budget_usd" numeric;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "budget_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "budget_paused_scope" text;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_budget_mode_check" CHECK ("agents"."budget_mode" in ('warn', 'pause', 'switch_model'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_run_budget_check" CHECK ("agents"."run_budget_usd" is null or ("agents"."run_budget_usd" > 0 and "agents"."run_budget_usd" <= 1000000));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_budget_paused_scope_check" CHECK ("agents"."budget_paused_scope" is null or "agents"."budget_paused_scope" in ('agent', 'run', 'org'));--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "monthly_budget_usd" numeric;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_monthly_budget_check" CHECK ("organizations"."monthly_budget_usd" is null or ("organizations"."monthly_budget_usd" > 0 and "organizations"."monthly_budget_usd" <= 1000000));--> statement-breakpoint
CREATE TABLE "budget_reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"run_id" text NOT NULL,
	"amount_usd" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_reservations_run_unique" UNIQUE("run_id"),
	CONSTRAINT "budget_reservations_amount_check" CHECK ("budget_reservations"."amount_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD CONSTRAINT "budget_reservations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD CONSTRAINT "budget_reservations_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD CONSTRAINT "budget_reservations_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_reservations_org_created_index" ON "budget_reservations" USING btree ("org_id","created_at");
