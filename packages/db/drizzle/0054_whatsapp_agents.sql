ALTER TABLE "whatsapp_contacts" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "whatsapp_contacts" ADD CONSTRAINT "whatsapp_contacts_notes_check" CHECK ("whatsapp_contacts"."notes" is null or char_length("whatsapp_contacts"."notes") <= 2000);--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "owner_kind" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "owner_agent_id" text;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "agent_access" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "reply_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "replied_through" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_owner_check" CHECK ("whatsapp_conversations"."owner_kind" in ('none', 'me', 'agent') and ("whatsapp_conversations"."owner_kind" = 'agent') = ("whatsapp_conversations"."owner_agent_id" is not null));--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_access_check" CHECK ("whatsapp_conversations"."agent_access" in ('none', 'approval', 'auto'));--> statement-breakpoint
CREATE INDEX "whatsapp_conversations_reply_due_index" ON "whatsapp_conversations" USING btree ("reply_due_at");--> statement-breakpoint
CREATE TABLE "whatsapp_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"kind" text DEFAULT 'text' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"origin" text NOT NULL,
	"member_id" text,
	"agent_id" text,
	"run_id" text,
	"approval_id" text,
	"scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"provider_message_id" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_outbox_kind_check" CHECK ("whatsapp_outbox"."kind" in ('text', 'read')),
	CONSTRAINT "whatsapp_outbox_status_check" CHECK ("whatsapp_outbox"."status" in ('pending_approval', 'scheduled', 'sending', 'sent', 'failed', 'canceled')),
	CONSTRAINT "whatsapp_outbox_origin_check" CHECK ("whatsapp_outbox"."origin" in ('member', 'agent')),
	CONSTRAINT "whatsapp_outbox_body_check" CHECK (char_length("whatsapp_outbox"."body") <= 4096)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_conversation_id_whatsapp_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."whatsapp_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_outbox_due_index" ON "whatsapp_outbox" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX "whatsapp_outbox_sent_index" ON "whatsapp_outbox" USING btree ("org_id","sent_at");
