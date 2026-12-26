-- GUI-62: caixa de atendimento (fila, responsáveis, prazos, notas internas, etiquetas e métricas).
CREATE TABLE "whatsapp_inbox_cycles" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"first_response_at" timestamp with time zone,
	"first_response_by" text,
	"member_replied" boolean DEFAULT false NOT NULL,
	"agent_replied" boolean DEFAULT false NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_member_id" text,
	"resolved_by_agent_only" boolean,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_inbox_cycles_first_by_check" CHECK ("whatsapp_inbox_cycles"."first_response_by" is null or "whatsapp_inbox_cycles"."first_response_by" in ('member', 'agent')),
	CONSTRAINT "whatsapp_inbox_cycles_summary_check" CHECK ("whatsapp_inbox_cycles"."summary" is null or char_length("whatsapp_inbox_cycles"."summary") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "whatsapp_inbox_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"member_id" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_inbox_notes_body_check" CHECK (char_length("whatsapp_inbox_notes"."body") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_cycles" ADD CONSTRAINT "whatsapp_inbox_cycles_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_cycles" ADD CONSTRAINT "whatsapp_inbox_cycles_conversation_id_whatsapp_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."whatsapp_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_cycles" ADD CONSTRAINT "whatsapp_inbox_cycles_resolved_by_member_id_members_id_fk" FOREIGN KEY ("resolved_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_notes" ADD CONSTRAINT "whatsapp_inbox_notes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_notes" ADD CONSTRAINT "whatsapp_inbox_notes_conversation_id_whatsapp_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."whatsapp_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_inbox_notes" ADD CONSTRAINT "whatsapp_inbox_notes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_inbox_cycles_org_resolved_index" ON "whatsapp_inbox_cycles" USING btree ("org_id","resolved_at");--> statement-breakpoint
CREATE INDEX "whatsapp_inbox_cycles_org_opened_index" ON "whatsapp_inbox_cycles" USING btree ("org_id","opened_at");--> statement-breakpoint
CREATE INDEX "whatsapp_inbox_notes_conversation_index" ON "whatsapp_inbox_notes" USING btree ("conversation_id","created_at");--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "inbox_status" text;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "inbox_cycle_id" text;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "assignee_member_id" text;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "response_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "sla_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_assignee_member_id_members_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_inbox_status_check" CHECK ("whatsapp_conversations"."inbox_status" is null or "whatsapp_conversations"."inbox_status" in ('open', 'waiting', 'resolved'));--> statement-breakpoint
CREATE INDEX "whatsapp_conversations_response_due_index" ON "whatsapp_conversations" USING btree ("response_due_at") WHERE "whatsapp_conversations"."response_due_at" is not null;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN "response_sla_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_response_sla_check" CHECK ("whatsapp_instances"."response_sla_minutes" between 1 and 10080);
