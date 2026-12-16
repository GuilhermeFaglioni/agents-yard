ALTER TABLE "agent_goals" ADD COLUMN "progress" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_goals" ADD CONSTRAINT "agent_goals_progress_check" CHECK ("agent_goals"."progress" between 0 and 100);
