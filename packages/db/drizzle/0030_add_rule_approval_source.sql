ALTER TABLE agent_rules DROP CONSTRAINT IF EXISTS agent_rules_source_check;
--> statement-breakpoint
ALTER TABLE agent_rules ADD CONSTRAINT agent_rules_source_check CHECK (source IN ('approval_denial', 'human_message', 'tool', 'add_rule'));
