ALTER TABLE "whatsapp_conversations" ADD COLUMN "is_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_messages" ADD COLUMN "attention" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN "digest_hour" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD CONSTRAINT "whatsapp_instances_digest_hour_check" CHECK ("whatsapp_instances"."digest_hour" between 0 and 23);--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD COLUMN "notify_whatsapp" boolean DEFAULT true NOT NULL;
