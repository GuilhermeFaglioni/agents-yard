ALTER TABLE "whatsapp_messages" ADD COLUMN "media_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "media_mime" text;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "media_file_name" text;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "media_size" integer;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "media_key" text;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "media_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "transcript" text;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "transcript_status" text;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_media_status_check" CHECK ("whatsapp_messages"."media_status" in ('none', 'pending', 'stored', 'failed', 'too_large'));--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_transcript_status_check" CHECK ("whatsapp_messages"."transcript_status" is null or "whatsapp_messages"."transcript_status" in ('pending', 'done', 'failed', 'unavailable'));--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_transcript_check" CHECK ("whatsapp_messages"."transcript" is null or char_length("whatsapp_messages"."transcript") <= 8000);--> statement-breakpoint
CREATE INDEX "whatsapp_messages_media_pending_index" ON "whatsapp_messages" USING btree ("media_status","created_at") WHERE "whatsapp_messages"."media_status" = 'pending' or "whatsapp_messages"."transcript_status" = 'pending';--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" DROP CONSTRAINT "whatsapp_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_kind_check" CHECK ("whatsapp_outbox"."kind" in ('text', 'read', 'media'));--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD COLUMN "media_kind" text;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD COLUMN "media_mime" text;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD COLUMN "media_file_name" text;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD COLUMN "media_size" integer;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD COLUMN "media_key" text;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_media_check" CHECK (("whatsapp_outbox"."kind" = 'media') = ("whatsapp_outbox"."media_key" is not null) and ("whatsapp_outbox"."media_kind" is null or "whatsapp_outbox"."media_kind" in ('image', 'video', 'audio', 'document')));--> statement-breakpoint
ALTER TABLE "semantic_chunks" DROP CONSTRAINT "semantic_chunks_kind_check";--> statement-breakpoint
ALTER TABLE "semantic_chunks" ADD CONSTRAINT "semantic_chunks_kind_check" CHECK ("semantic_chunks"."source_kind" in ('message', 'run_summary', 'rule', 'agent_memory', 'team_memory', 'whatsapp_message'));
