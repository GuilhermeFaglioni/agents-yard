ALTER TABLE "messages" ADD CONSTRAINT "messages_author_check" CHECK ((
    ("messages"."author_kind" = 'member' and "messages"."author_member_id" is not null and "messages"."author_agent_id" is null) or
    ("messages"."author_kind" = 'agent' and "messages"."author_member_id" is null and "messages"."author_agent_id" is not null) or
    ("messages"."author_kind" = 'system' and "messages"."author_member_id" is null and "messages"."author_agent_id" is null)
  ));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_body_check" CHECK (char_length("messages"."body") between 1 and 20000 and length(btrim("messages"."body")) > 0);--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_hop_check" CHECK ("messages"."hop" >= 0);