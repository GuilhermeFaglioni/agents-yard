CREATE TABLE IF NOT EXISTS agent_rules (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  text text NOT NULL,
  author_member_id text REFERENCES members(id) ON DELETE SET NULL,
  source text NOT NULL,
  source_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_rules_text_length_check CHECK (length(trim(text)) BETWEEN 1 AND 500),
  CONSTRAINT agent_rules_source_check CHECK (source IN ('approval_denial', 'human_message', 'tool'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS agent_rules_org_agent_created_idx ON agent_rules(org_id, agent_id, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS agent_rules_tool_grant_unique ON agent_rules(agent_id, source_id) WHERE source = 'tool' AND source_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE skill_files DROP CONSTRAINT IF EXISTS skill_files_content_size_check;
--> statement-breakpoint
ALTER TABLE skill_files ADD CONSTRAINT skill_files_content_size_check CHECK (octet_length(content) <= 262144) NOT VALID;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
