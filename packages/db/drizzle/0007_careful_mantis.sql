CREATE INDEX "messages_channel_created_id_index" ON "messages" USING btree ("channel_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_channel_client_id_unique" ON "messages" USING btree ("channel_id","client_id") WHERE "messages"."client_id" is not null;--> statement-breakpoint
ALTER TABLE "machines" ADD CONSTRAINT "machines_token_hash_unique" UNIQUE("token_hash");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_client_id_length_check" CHECK ("messages"."client_id" is null or char_length("messages"."client_id") <= 64);