CREATE TABLE "team_members" (
	"team_id" text NOT NULL,
	"agent_id" text NOT NULL,
	CONSTRAINT "team_members_team_id_agent_id_pk" PRIMARY KEY("team_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"avatar" jsonb,
	"leader_agent_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "teams_org_name_unique" UNIQUE("org_id","name"),
	CONSTRAINT "teams_name_length_check" CHECK (char_length("teams"."name") between 1 and 80),
	CONSTRAINT "teams_description_length_check" CHECK (char_length("teams"."description") <= 280)
);
--> statement-breakpoint
ALTER TABLE "tasks" RENAME COLUMN "source_message_id" TO "origin_message_id";--> statement-breakpoint
ALTER TABLE "task_events" DROP CONSTRAINT "task_events_kind_check";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_source_message_id_messages_id_fk";
--> statement-breakpoint
DROP INDEX "tasks_channel_created_at_index";--> statement-breakpoint
ALTER TABLE "agent_runs" ALTER COLUMN "channel_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "channel_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "channel_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "assignee_agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "origin_channel_id" text;--> statement-breakpoint
UPDATE "tasks" SET "origin_channel_id" = "channel_id";--> statement-breakpoint
UPDATE "tasks" SET "channel_id" = NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "assignee_kind" text DEFAULT 'agent' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "assignee_team_id" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "assignee_member_id" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "has_blocked_child" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_leader_agent_id_agents_id_fk" FOREIGN KEY ("leader_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_origin_channel_id_channels_id_fk" FOREIGN KEY ("origin_channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_team_id_teams_id_fk" FOREIGN KEY ("assignee_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_member_id_members_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_origin_message_id_messages_id_fk" FOREIGN KEY ("origin_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_origin_channel_created_at_index" ON "tasks" USING btree ("origin_channel_id","created_at");--> statement-breakpoint
CREATE INDEX "tasks_assignee_team_status_index" ON "tasks" USING btree ("assignee_team_id","status");--> statement-breakpoint
CREATE INDEX "tasks_assignee_member_status_index" ON "tasks" USING btree ("assignee_member_id","status");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_channel_task_check" CHECK ("messages"."channel_id" is not null or "messages"."task_id" is not null);--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_kind_check" CHECK ("task_events"."kind" in ('created', 'started', 'submitted', 'approved', 'rejected', 'blocked', 'unblocked', 'child_blocked', 'commented', 'canceled', 'reminded', 'edited'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_check" CHECK ((
        ("tasks"."assignee_kind" = 'agent' and num_nonnulls("tasks"."assignee_agent_id", "tasks"."assignee_team_id", "tasks"."assignee_member_id") = 1 and "tasks"."assignee_agent_id" is not null) or
        ("tasks"."assignee_kind" = 'team' and num_nonnulls("tasks"."assignee_agent_id", "tasks"."assignee_team_id", "tasks"."assignee_member_id") = 1 and "tasks"."assignee_team_id" is not null) or
        ("tasks"."assignee_kind" = 'member' and num_nonnulls("tasks"."assignee_agent_id", "tasks"."assignee_team_id", "tasks"."assignee_member_id") = 1 and "tasks"."assignee_member_id" is not null)
      ));
