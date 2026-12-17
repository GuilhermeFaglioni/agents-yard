ALTER TABLE "agents" ADD COLUMN "monthly_budget_usd" numeric;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "budget_alert_percent" integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_monthly_budget_check" CHECK ("agents"."monthly_budget_usd" is null or ("agents"."monthly_budget_usd" > 0 and "agents"."monthly_budget_usd" <= 1000000));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_budget_alert_percent_check" CHECK ("agents"."budget_alert_percent" between 1 and 100);
