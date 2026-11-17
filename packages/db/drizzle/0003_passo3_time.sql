ALTER TABLE "agent_runs" ADD COLUMN "reason" text DEFAULT 'mention' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "effort" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "role" text DEFAULT 'agent' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "chief_agent_id" text;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "agents_always_reply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "topic" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "root_message_id" text;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_chief_agent_id_agents_id_fk" FOREIGN KEY ("chief_agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_root_message_id_messages_id_fk" FOREIGN KEY ("root_message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
WITH oldest_agents AS (
	SELECT "id", row_number() OVER (PARTITION BY "org_id" ORDER BY "created_at", "id") AS position
	FROM "agents"
)
UPDATE "agents"
SET "role" = 'workspace_bot',
	"description" = 'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo'
WHERE "id" IN (SELECT "id" FROM oldest_agents WHERE position = 1);--> statement-breakpoint
CREATE UNIQUE INDEX "agents_org_workspace_bot_unique" ON "agents" USING btree ("org_id") WHERE "agents"."role" = 'workspace_bot';--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_reason_check" CHECK ("agent_runs"."reason" in ('mention', 'chief', 'handoff'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_description_length_check" CHECK (char_length("agents"."description") <= 280);--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_effort_check" CHECK ("agents"."effort" is null or "agents"."effort" in ('low', 'medium', 'high', 'xhigh', 'max'));--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_role_check" CHECK ("agents"."role" in ('agent', 'workspace_bot'));--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_topic_length_check" CHECK (char_length("channels"."topic") <= 280);
