CREATE OR REPLACE FUNCTION enqueue_team_member_routine_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE team_org_id text;
DECLARE team_name text;
DECLARE agent_name text;
DECLARE chain_depth integer;
BEGIN
  SELECT org_id, name INTO team_org_id, team_name FROM teams WHERE id = NEW.team_id;
  SELECT name INTO agent_name FROM agents WHERE id = NEW.agent_id;
  -- Depth of the event chain that caused this insert (set per transaction via yard.event_depth); 0 for user-driven changes.
  chain_depth := LEAST(3, GREATEST(0, COALESCE(NULLIF(current_setting('yard.event_depth', true), '')::integer, 0)));
  INSERT INTO routine_event_outbox (id, org_id, event_type, event_depth, event_data)
  VALUES (md5(random()::text || clock_timestamp()::text), team_org_id, 'agent.added_to_team', chain_depth,
    jsonb_build_object('teamId', NEW.team_id, 'teamName', team_name, 'agentId', NEW.agent_id, 'agentName', agent_name));
  RETURN NEW;
END;
$$;
