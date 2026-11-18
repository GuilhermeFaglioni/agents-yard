ALTER TABLE "teams" DROP CONSTRAINT "teams_org_name_unique";--> statement-breakpoint
ALTER TABLE "agent_questions" ALTER COLUMN "channel_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "channel_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "teams_org_name_active_unique" ON "teams" USING btree ("org_id","name") WHERE "teams"."deleted_at" is null;