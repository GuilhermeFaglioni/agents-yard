ALTER TABLE "conversations" ADD COLUMN "opening_message_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_opening_message_id_messages_id_fk" FOREIGN KEY ("opening_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;
