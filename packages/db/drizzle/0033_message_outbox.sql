CREATE OR REPLACE FUNCTION enqueue_message_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_depth integer;
DECLARE listens_for_messages boolean;
BEGIN
  SELECT event_depth INTO source_depth FROM tasks WHERE id = COALESCE(NEW.task_id, NEW.sent_by_task_id);
  IF source_depth IS NULL AND NEW.run_id IS NOT NULL THEN
    SELECT event_depth INTO source_depth FROM agent_runs WHERE id = NEW.run_id;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM routines
    WHERE org_id = NEW.org_id
      AND enabled = true
      AND deleted_at IS NULL
      AND schedule_kind = 'app_event'
      AND CASE
        WHEN jsonb_typeof(event_filter -> 'events') = 'array'
          THEN jsonb_array_length(event_filter -> 'events') = 0
            OR (event_filter -> 'events') ? 'message.created'
        ELSE true
      END
  ) INTO listens_for_messages;

  IF listens_for_messages THEN
    INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
    VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'message.created', COALESCE(source_depth, 0),
      jsonb_build_object('messageId', NEW.id), NEW.created_at);
  END IF;
  RETURN NEW;
END;
$$;
