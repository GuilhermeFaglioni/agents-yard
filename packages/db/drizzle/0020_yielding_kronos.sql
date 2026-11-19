ALTER TABLE "agent_runs" DROP CONSTRAINT "agent_runs_reason_check";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "task_ref_status" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_reason_check" CHECK ("agent_runs"."reason" in ('mention', 'chief', 'handoff', 'task', 'verify', 'dm', 'message') or left("agent_runs"."reason", 6) = 'child_');--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_task_ref_status_check" CHECK ("messages"."task_ref_status" is null or ("messages"."author_kind" = 'system' and "messages"."task_id" is not null and "messages"."task_ref_status" in ('done', 'blocked', 'canceled')));
