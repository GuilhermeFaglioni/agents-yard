ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_org_handle_unique" UNIQUE("org_id","handle");--> statement-breakpoint
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_channel_member_unique" UNIQUE("channel_id","member_id");--> statement-breakpoint
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_channel_agent_unique" UNIQUE("channel_id","agent_id");--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_org_name_unique" UNIQUE("org_id","name");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_org_user_unique" UNIQUE("org_id","user_id");--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_seq_check" CHECK ("agent_run_steps"."seq" >= 1);--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_kind_check" CHECK ("agent_run_steps"."kind" in ('context', 'model_call', 'message', 'error'));--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_hop_check" CHECK ("agent_runs"."hop" >= 0);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_handle_check" CHECK ("agents"."handle" ~ '^[a-z0-9_]{2,32}$');--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_name_check" CHECK (char_length("agents"."name") between 1 and 80);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_brain_check" CHECK ("agents"."brain" = 'claude_code');--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_name_check" CHECK ("channels"."name" ~ '^[a-z0-9-]{1,80}$');--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_role_check" CHECK ("members"."role" in ('owner', 'member'));--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_kind_check" CHECK ("usage_records"."kind" = 'agent');--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_source_check" CHECK ("usage_records"."source" in ('plan', 'api'));