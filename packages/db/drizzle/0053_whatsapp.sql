CREATE TABLE "whatsapp_instances" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"provider" text NOT NULL,
	"instance_name" text NOT NULL,
	"webhook_secret" text NOT NULL,
	"status" text DEFAULT 'disconnected' NOT NULL,
	"phone_jid" text,
	"profile_name" text,
	"connected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_instances_org_unique" UNIQUE("org_id"),
	CONSTRAINT "whatsapp_instances_name_unique" UNIQUE("instance_name"),
	CONSTRAINT "whatsapp_instances_provider_check" CHECK ("whatsapp_instances"."provider" in ('whatsmiau', 'fake')),
	CONSTRAINT "whatsapp_instances_status_check" CHECK ("whatsapp_instances"."status" in ('disconnected', 'connecting', 'connected'))
);
--> statement-breakpoint
CREATE TABLE "whatsapp_contacts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"jid" text NOT NULL,
	"name" text,
	"push_name" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_contacts_org_jid_unique" UNIQUE("org_id","jid")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_conversations" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"jid" text NOT NULL,
	"title" text,
	"is_group" boolean DEFAULT false NOT NULL,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"last_message_at" timestamp with time zone,
	"last_message_preview" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_conversations_org_jid_unique" UNIQUE("org_id","jid"),
	CONSTRAINT "whatsapp_conversations_unread_check" CHECK ("whatsapp_conversations"."unread_count" >= 0),
	CONSTRAINT "whatsapp_conversations_preview_check" CHECK (char_length("whatsapp_conversations"."last_message_preview") <= 200)
);
--> statement-breakpoint
CREATE TABLE "whatsapp_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"provider_message_id" text NOT NULL,
	"from_me" boolean NOT NULL,
	"sender_jid" text,
	"sender_name" text,
	"kind" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text,
	"sent_at" timestamp with time zone NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_messages_provider_unique" UNIQUE("org_id","conversation_id","provider_message_id"),
	CONSTRAINT "whatsapp_messages_kind_check" CHECK ("whatsapp_messages"."kind" in ('text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contact', 'poll', 'reaction', 'other')),
	CONSTRAINT "whatsapp_messages_status_check" CHECK ("whatsapp_messages"."status" is null or "whatsapp_messages"."status" in ('pending', 'sent', 'delivered', 'read', 'failed')),
	CONSTRAINT "whatsapp_messages_body_check" CHECK (char_length("whatsapp_messages"."body") <= 8000)
);
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_contacts" ADD CONSTRAINT "whatsapp_contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_conversation_id_whatsapp_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."whatsapp_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_conversations_recent_index" ON "whatsapp_conversations" USING btree ("org_id","last_message_at");--> statement-breakpoint
CREATE INDEX "whatsapp_messages_conversation_sent_index" ON "whatsapp_messages" USING btree ("conversation_id","sent_at");
