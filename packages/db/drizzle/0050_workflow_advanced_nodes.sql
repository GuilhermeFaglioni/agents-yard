ALTER TABLE "workflow_runs" ADD COLUMN "parent_step_id" text;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "depth" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "item_index" integer;--> statement-breakpoint
ALTER TABLE "workflow_run_steps" ADD COLUMN "attempt" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" DROP CONSTRAINT "workflow_runs_trigger_kind_check";--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_trigger_kind_check" CHECK ("workflow_runs"."trigger_kind" in ('manual', 'schedule', 'subworkflow', 'error'));--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_parent_item_unique" ON "workflow_runs" USING btree ("parent_step_id","item_index") WHERE "workflow_runs"."parent_step_id" is not null;
