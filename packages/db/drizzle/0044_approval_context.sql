ALTER TABLE "approvals" ADD COLUMN "directory" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "risk" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_risk_check" CHECK ("approvals"."risk" is null or "approvals"."risk" in ('low', 'medium', 'high'));
