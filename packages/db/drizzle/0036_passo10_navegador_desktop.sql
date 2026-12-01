CREATE TABLE "agent_browser_domains" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"domain" text NOT NULL,
	"free_actions" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_browser_domains_agent_domain_unique" UNIQUE("agent_id","domain")
);
--> statement-breakpoint
CREATE TABLE "agent_desktop_apps" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"bundle_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_desktop_apps_agent_bundle_unique" UNIQUE("agent_id","bundle_id")
);
--> statement-breakpoint
CREATE TABLE "profile_deletions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"kind" text NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"path" text NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_evidence_run_kind_seq_unique" UNIQUE("run_id","kind","seq"),
	CONSTRAINT "run_evidence_kind_check" CHECK ("run_evidence"."kind" in ('browser', 'desktop'))
);
--> statement-breakpoint
CREATE TABLE "run_human_help" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"motivo" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "run_human_help_status_check" CHECK ("run_human_help"."status" in ('pending', 'resolved', 'cancelled', 'timeout'))
);
--> statement-breakpoint
CREATE TABLE "screen_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"run_id" text NOT NULL,
	"task_id" text,
	"kind" text NOT NULL,
	"machine_id" text NOT NULL,
	"approval_id" text,
	"validity" text,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"stopped_by_member_id" text,
	CONSTRAINT "screen_sessions_kind_check" CHECK ("screen_sessions"."kind" in ('browser', 'desktop')),
	CONSTRAINT "screen_sessions_validity_check" CHECK ("screen_sessions"."validity" is null or "screen_sessions"."validity" in ('15m', '1h', 'run')),
	CONSTRAINT "screen_sessions_end_reason_check" CHECK ("screen_sessions"."end_reason" is null or "screen_sessions"."end_reason" in ('expired', 'run_ended', 'stopped_by_user', 'disabled', 'permissions_revoked', 'idle', 'closed_by_agent', 'error', 'runner_lost'))
);
--> statement-breakpoint
ALTER TABLE "agent_run_steps" DROP CONSTRAINT "agent_run_steps_kind_check";--> statement-breakpoint
ALTER TABLE "agent_runs" DROP CONSTRAINT "agent_runs_status_check";--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD COLUMN "evidence_id" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "browser_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "desktop_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "browser_profile_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "decider_scope" text DEFAULT 'channel' NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "validity" text;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "system_reason" text;--> statement-breakpoint
ALTER TABLE "machines" ADD COLUMN "capabilities" jsonb;--> statement-breakpoint
ALTER TABLE "agent_browser_domains" ADD CONSTRAINT "agent_browser_domains_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_browser_domains" ADD CONSTRAINT "agent_browser_domains_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_desktop_apps" ADD CONSTRAINT "agent_desktop_apps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_desktop_apps" ADD CONSTRAINT "agent_desktop_apps_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_deletions" ADD CONSTRAINT "profile_deletions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_deletions" ADD CONSTRAINT "profile_deletions_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evidence" ADD CONSTRAINT "run_evidence_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evidence" ADD CONSTRAINT "run_evidence_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_evidence" ADD CONSTRAINT "run_evidence_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_human_help" ADD CONSTRAINT "run_human_help_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_human_help" ADD CONSTRAINT "run_human_help_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_human_help" ADD CONSTRAINT "run_human_help_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_sessions" ADD CONSTRAINT "screen_sessions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_sessions" ADD CONSTRAINT "screen_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_sessions" ADD CONSTRAINT "screen_sessions_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_sessions" ADD CONSTRAINT "screen_sessions_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_evidence_org_index" ON "run_evidence" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "run_human_help_run_pending_unique" ON "run_human_help" USING btree ("run_id") WHERE "run_human_help"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "screen_sessions_org_agent_ended_index" ON "screen_sessions" USING btree ("org_id","agent_id","ended_at");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_sessions_agent_kind_active_unique" ON "screen_sessions" USING btree ("agent_id","kind") WHERE "screen_sessions"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "screen_sessions_machine_desktop_active_unique" ON "screen_sessions" USING btree ("machine_id") WHERE "screen_sessions"."kind" = 'desktop' and "screen_sessions"."ended_at" is null;--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_evidence_id_run_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."run_evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_kind_check" CHECK ("agent_run_steps"."kind" in ('context', 'model_call', 'message', 'error', 'tool_call', 'tool_result', 'approval', 'question', 'silent', 'delegate', 'task', 'message_sent', 'memory_updated', 'team_memory_updated', 'skill_used', 'screenshot'));--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_status_check" CHECK ("agent_runs"."status" in ('queued', 'running', 'waiting_approval', 'waiting_input', 'waiting_agents', 'waiting_human', 'done', 'failed', 'canceled'));--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decider_scope_check" CHECK ("approvals"."decider_scope" in ('channel', 'owner'));--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_validity_check" CHECK ("approvals"."validity" is null or "approvals"."validity" in ('15m', '1h', 'run'));
--> statement-breakpoint
UPDATE "mcp_servers" SET "preset_key" = NULL WHERE "preset_key" = 'playwright-mcp';
