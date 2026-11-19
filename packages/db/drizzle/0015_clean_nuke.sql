ALTER TABLE "agent_run_steps" DROP CONSTRAINT "agent_run_steps_kind_check";--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "tools" jsonb DEFAULT '["Read","Glob","Grep","Write","Edit","Bash"]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "memory" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "memory" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_kind_check" CHECK ("agent_run_steps"."kind" in ('context', 'model_call', 'message', 'error', 'tool_call', 'tool_result', 'approval', 'question', 'silent', 'delegate', 'task', 'message_sent', 'memory_updated', 'team_memory_updated', 'skill_used'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_tools_check" CHECK (jsonb_typeof("agents"."tools") = 'array' and jsonb_array_length("agents"."tools") <= 8 and "agents"."tools" <@ '["Read","Glob","Grep","Write","Edit","Bash","WebFetch","WebSearch"]'::jsonb);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_memory_length_check" CHECK (char_length("agents"."memory") <= 8000);--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_memory_length_check" CHECK (char_length("teams"."memory") <= 8000);