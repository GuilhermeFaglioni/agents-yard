ALTER TABLE "agent_runs" ADD COLUMN "event_depth" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_event_depth_check" CHECK ("agent_runs"."event_depth" between 0 and 3);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enqueue_message_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_depth integer;
BEGIN
  SELECT event_depth INTO source_depth FROM tasks WHERE id = COALESCE(NEW.task_id, NEW.sent_by_task_id);
  IF source_depth IS NULL AND NEW.run_id IS NOT NULL THEN
    SELECT event_depth INTO source_depth FROM agent_runs WHERE id = NEW.run_id;
  END IF;
  INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
  VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'message.created', COALESCE(source_depth, 0),
    jsonb_build_object('messageId', NEW.id, 'channelId', NEW.channel_id, 'body', NEW.body,
      'authorKind', NEW.author_kind, 'authorAgentId', NEW.author_agent_id, 'authorMemberId', NEW.author_member_id,
      'taskId', COALESCE(NEW.task_id, NEW.sent_by_task_id)), NEW.created_at);
  RETURN NEW;
END;
$$;
