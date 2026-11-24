ALTER TABLE "organizations" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "default_follow_up" text DEFAULT 'live' NOT NULL;
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "default_follow_up_interval" integer DEFAULT 15 NOT NULL;
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_default_follow_up_check" CHECK ("default_follow_up" in ('live', 'checkups', 'result_only'));
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_default_follow_up_interval_check" CHECK ("default_follow_up_interval" in (5, 15, 30, 60));
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "due_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "reminded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "overdue_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "reminder_offset_minutes" integer DEFAULT 60 NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_reminder_offset_check" CHECK ("reminder_offset_minutes" between 1 and 10080);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "follow_up" text DEFAULT 'live' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "follow_up_interval" integer DEFAULT 15 NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "origin_kind" text DEFAULT 'manual' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "origin_id" text;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "event_depth" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_follow_up_check" CHECK ("follow_up" in ('live', 'checkups', 'result_only'));
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_follow_up_interval_check" CHECK ("follow_up_interval" in (5, 15, 30, 60));
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_origin_kind_check" CHECK ("origin_kind" in ('manual', 'routine', 'webhook', 'app_event', 'agent'));
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_event_depth_check" CHECK ("event_depth" between 0 and 3);
--> statement-breakpoint
CREATE INDEX "tasks_due_at_index" ON "tasks" USING btree ("org_id", "due_at") WHERE "due_at" is not null and "status" in ('open', 'in_progress', 'blocked', 'in_review');
--> statement-breakpoint
CREATE INDEX "tasks_overdue_at_index" ON "tasks" USING btree ("org_id", "overdue_at" DESC) WHERE "overdue_at" is not null;
--> statement-breakpoint
CREATE TABLE "routines" (
 "id" text PRIMARY KEY, "org_id" text NOT NULL REFERENCES "organizations"("id"), "name" text NOT NULL,
 "owner_kind" text NOT NULL, "owner_agent_id" text REFERENCES "agents"("id"), "owner_team_id" text REFERENCES "teams"("id"),
 "created_by_member_id" text NOT NULL REFERENCES "members"("id"), "enabled" boolean DEFAULT true NOT NULL,
 "timezone" text NOT NULL, "schedule_kind" text NOT NULL, "cron_expression" text,
 "destination_channel_id" text REFERENCES "channels"("id"), "task_title" text NOT NULL, "task_description" text DEFAULT '' NOT NULL,
 "task_criteria" jsonb NOT NULL, "assignee_kind" text NOT NULL, "assignee_agent_id" text REFERENCES "agents"("id"),
 "assignee_team_id" text REFERENCES "teams"("id"), "follow_up" text DEFAULT 'live' NOT NULL,
 "follow_up_interval" integer DEFAULT 15 NOT NULL, "daily_limit" integer DEFAULT 24 NOT NULL,
 "last_scheduled_at" timestamp with time zone, "next_run_at" timestamp with time zone, "deleted_at" timestamp with time zone,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT "routines_owner_check" CHECK (("owner_kind" = 'agent' and "owner_agent_id" is not null and "owner_team_id" is null) or ("owner_kind" = 'team' and "owner_agent_id" is null and "owner_team_id" is not null)),
 CONSTRAINT "routines_schedule_check" CHECK (("schedule_kind" = 'cron' and "cron_expression" is not null) or ("schedule_kind" in ('webhook', 'app_event') and "cron_expression" is null)),
 CONSTRAINT "routines_daily_limit_check" CHECK ("daily_limit" between 1 and 1000),
 CONSTRAINT "routines_assignee_check" CHECK (("assignee_kind" = 'agent' and "assignee_agent_id" is not null and "assignee_team_id" is null) or ("assignee_kind" = 'team' and "assignee_agent_id" is null and "assignee_team_id" is not null)),
 CONSTRAINT "routines_follow_up_check" CHECK ("follow_up" in ('live', 'checkups', 'result_only')),
 CONSTRAINT "routines_follow_up_interval_check" CHECK ("follow_up_interval" in (5, 15, 30, 60))
);
--> statement-breakpoint
CREATE INDEX "routines_org_enabled_next_run_index" ON "routines" USING btree ("org_id", "enabled", "next_run_at");
--> statement-breakpoint
CREATE INDEX "routines_org_owner_agent_index" ON "routines" USING btree ("org_id", "owner_agent_id");
--> statement-breakpoint
CREATE INDEX "routines_org_owner_team_index" ON "routines" USING btree ("org_id", "owner_team_id");
--> statement-breakpoint
CREATE TABLE "routine_runs" (
 "id" text PRIMARY KEY, "org_id" text NOT NULL REFERENCES "organizations"("id"),
 "routine_id" text NOT NULL REFERENCES "routines"("id"), "scheduled_for" timestamp with time zone NOT NULL,
 "started_at" timestamp with time zone DEFAULT now() NOT NULL, "finished_at" timestamp with time zone,
 "status" text NOT NULL, "task_id" text REFERENCES "tasks"("id"), "error_code" text, "attempts" integer DEFAULT 0 NOT NULL,
 "trigger_kind" text NOT NULL, "event_depth" integer DEFAULT 0 NOT NULL, "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT "routine_runs_status_check" CHECK ("status" in ('queued', 'running', 'created', 'failed', 'skipped')),
 CONSTRAINT "routine_runs_trigger_kind_check" CHECK ("trigger_kind" in ('schedule', 'manual', 'webhook', 'app_event')),
 CONSTRAINT "routine_runs_event_depth_check" CHECK ("event_depth" between 0 and 3)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "routine_runs_dedupe_unique" ON "routine_runs" ("routine_id", "scheduled_for", "trigger_kind") WHERE "trigger_kind" <> 'manual';
--> statement-breakpoint
CREATE INDEX "routine_runs_org_routine_created_index" ON "routine_runs" USING btree ("org_id", "routine_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "routine_runs_status_scheduled_index" ON "routine_runs" USING btree ("status", "scheduled_for");
--> statement-breakpoint
ALTER TABLE "task_events" DROP CONSTRAINT "task_events_kind_check";
--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_kind_check" CHECK ("kind" in ('created', 'started', 'submitted', 'approved', 'rejected', 'blocked', 'unblocked', 'child_blocked', 'commented', 'canceled', 'reminded', 'overdue', 'edited', 'waiting_children', 'message_sent', 'run_summary', 'review_verdict', 'fix_round'));
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "routine_run_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_routine_run_unique" ON "tasks" USING btree ("routine_run_id") WHERE "routine_run_id" is not null;
