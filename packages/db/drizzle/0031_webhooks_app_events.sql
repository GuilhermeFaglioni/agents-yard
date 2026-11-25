ALTER TABLE routines ADD COLUMN secret_ciphertext text;
--> statement-breakpoint
ALTER TABLE routines ADD COLUMN event_filter jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN event_context text;
--> statement-breakpoint
ALTER TABLE tasks ADD CONSTRAINT tasks_event_context_size_check CHECK (event_context IS NULL OR octet_length(event_context) <= 262144);
--> statement-breakpoint
ALTER TABLE routine_runs ADD COLUMN source_event_id text;
--> statement-breakpoint
ALTER TABLE routine_runs ADD COLUMN payload_sha256 text;
--> statement-breakpoint
DROP INDEX routine_runs_dedupe_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX routine_runs_schedule_dedupe_unique ON routine_runs (routine_id, scheduled_for, trigger_kind) WHERE trigger_kind = 'schedule';
--> statement-breakpoint
CREATE UNIQUE INDEX routine_runs_source_event_unique ON routine_runs (routine_id, source_event_id) WHERE source_event_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX routine_runs_webhook_payload_window_index ON routine_runs (routine_id, payload_sha256, scheduled_for DESC) WHERE payload_sha256 IS NOT NULL;
--> statement-breakpoint
CREATE TABLE webhook_deliveries (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  routine_id text NOT NULL REFERENCES routines(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  event_name text,
  status text NOT NULL,
  http_status integer NOT NULL,
  payload_sha256 text,
  task_id text REFERENCES tasks(id),
  error_code text,
  CONSTRAINT webhook_deliveries_status_check CHECK (status IN ('accepted', 'rejected', 'queued', 'created', 'failed'))
);
--> statement-breakpoint
CREATE INDEX webhook_deliveries_org_routine_received_index ON webhook_deliveries (org_id, routine_id, received_at DESC);
--> statement-breakpoint
CREATE TABLE webhook_rate_limits (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  routine_id text REFERENCES routines(id),
  limiter_kind text NOT NULL,
  bucket_key text NOT NULL,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0,
  blocked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT webhook_rate_limits_kind_check CHECK (limiter_kind IN ('routine_requests', 'ip_rejections')),
  CONSTRAINT webhook_rate_limits_count_check CHECK (request_count >= 0),
  CONSTRAINT webhook_rate_limits_scope_check CHECK ((limiter_kind = 'routine_requests' AND routine_id IS NOT NULL) OR limiter_kind = 'ip_rejections')
);
--> statement-breakpoint
CREATE UNIQUE INDEX webhook_rate_limits_bucket_unique ON webhook_rate_limits (limiter_kind, bucket_key, window_started_at);
--> statement-breakpoint
CREATE INDEX webhook_rate_limits_blocked_index ON webhook_rate_limits (limiter_kind, bucket_key, blocked_until) WHERE blocked_until IS NOT NULL;
--> statement-breakpoint
CREATE TABLE routine_event_outbox (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  event_type text NOT NULL,
  event_depth integer NOT NULL DEFAULT 0,
  event_data jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT routine_event_outbox_depth_check CHECK (event_depth BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE INDEX routine_event_outbox_pending_index ON routine_event_outbox (occurred_at, id) WHERE processed_at IS NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enqueue_task_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
    VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'task.created', NEW.event_depth,
      jsonb_build_object('taskId', NEW.id, 'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
        'assigneeKind', NEW.assignee_kind, 'assigneeAgentId', NEW.assignee_agent_id, 'assigneeTeamId', NEW.assignee_team_id, 'assigneeMemberId', NEW.assignee_member_id,
        'channelId', NEW.origin_channel_id), NEW.created_at);
  ELSE
    IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'done' THEN
      INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
      VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'task.completed', NEW.event_depth,
        jsonb_build_object('taskId', NEW.id, 'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
          'assigneeKind', NEW.assignee_kind, 'assigneeAgentId', NEW.assignee_agent_id, 'assigneeTeamId', NEW.assignee_team_id, 'assigneeMemberId', NEW.assignee_member_id,
          'channelId', NEW.origin_channel_id), now());
    ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'blocked' THEN
      INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
      VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'task.blocked', NEW.event_depth,
        jsonb_build_object('taskId', NEW.id, 'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
          'assigneeKind', NEW.assignee_kind, 'assigneeAgentId', NEW.assignee_agent_id, 'assigneeTeamId', NEW.assignee_team_id, 'assigneeMemberId', NEW.assignee_member_id,
          'channelId', NEW.origin_channel_id), now());
    ELSIF OLD.overdue_at IS NULL AND NEW.overdue_at IS NOT NULL THEN
      INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
      VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'task.overdue', NEW.event_depth,
        jsonb_build_object('taskId', NEW.id, 'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
          'assigneeKind', NEW.assignee_kind, 'assigneeAgentId', NEW.assignee_agent_id, 'assigneeTeamId', NEW.assignee_team_id, 'assigneeMemberId', NEW.assignee_member_id,
          'channelId', NEW.origin_channel_id), now());
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tasks_routine_event_outbox AFTER INSERT OR UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION enqueue_task_routine_event();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enqueue_message_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_depth integer;
BEGIN
  SELECT event_depth INTO source_depth FROM tasks WHERE id = COALESCE(NEW.task_id, NEW.sent_by_task_id);
  INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data, occurred_at)
  VALUES (md5(random()::text || clock_timestamp()::text), NEW.org_id, 'message.created', COALESCE(source_depth, 0),
    jsonb_build_object('messageId', NEW.id, 'channelId', NEW.channel_id, 'body', NEW.body,
      'authorKind', NEW.author_kind, 'authorAgentId', NEW.author_agent_id, 'authorMemberId', NEW.author_member_id,
      'taskId', COALESCE(NEW.task_id, NEW.sent_by_task_id)), NEW.created_at);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER messages_routine_event_outbox AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION enqueue_message_routine_event();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION enqueue_team_member_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE team_org_id text;
DECLARE team_name text;
DECLARE agent_name text;
BEGIN
  SELECT org_id, name INTO team_org_id, team_name FROM teams WHERE id = NEW.team_id;
  SELECT name INTO agent_name FROM agents WHERE id = NEW.agent_id;
  INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data)
  VALUES (md5(random()::text || clock_timestamp()::text), team_org_id, 'agent.added_to_team', 0,
    jsonb_build_object('teamId', NEW.team_id, 'teamName', team_name, 'agentId', NEW.agent_id, 'agentName', agent_name));
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER team_members_routine_event_outbox AFTER INSERT ON team_members FOR EACH ROW EXECUTE FUNCTION enqueue_team_member_routine_event();
