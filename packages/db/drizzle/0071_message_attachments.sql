-- Passo 15 · 03: imagens e PDFs enviados na conversa. Mensagem de pessoa pode vir só com anexo.
CREATE TABLE "message_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"media_type" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer,
	"height" integer,
	"locked" boolean DEFAULT false NOT NULL,
	"content" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_attachments_message_position_unique" UNIQUE("message_id","position"),
	CONSTRAINT "message_attachments_type_check" CHECK ("message_attachments"."media_type" in ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf')),
	CONSTRAINT "message_attachments_size_check" CHECK (octet_length("message_attachments"."content") = "message_attachments"."size" and "message_attachments"."size" <= 10485760)
);
--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_body_check";
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_body_check" CHECK (char_length("messages"."body") <= 20000 and (length(btrim("messages"."body")) > 0 or "messages"."author_kind" = 'member'));
