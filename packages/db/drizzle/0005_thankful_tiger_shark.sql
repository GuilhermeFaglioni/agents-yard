ALTER TABLE "agent_run_steps" DROP CONSTRAINT "agent_run_steps_kind_check";--> statement-breakpoint
ALTER TABLE "agent_runs" DROP CONSTRAINT "agent_runs_status_check";--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "parent_run_id" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "task" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_parent_run_id_agent_runs_id_fk" FOREIGN KEY ("parent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_kind_check" CHECK ("agent_run_steps"."kind" in ('context', 'model_call', 'message', 'error', 'tool_call', 'tool_result', 'approval', 'question', 'silent', 'delegate'));--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_status_check" CHECK ("agent_runs"."status" in ('queued', 'running', 'waiting_approval', 'waiting_input', 'waiting_agents', 'done', 'failed', 'canceled'));