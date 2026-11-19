CREATE TABLE "skills" (
  "id" text PRIMARY KEY NOT NULL,
  "org_id" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "when_to_use" text NOT NULL,
  "instructions_markdown" text DEFAULT '' NOT NULL,
  "scope" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "skills_scope_check" CHECK ("scope" in ('workspace', 'teams', 'agents'))
);
--> statement-breakpoint
CREATE TABLE "skill_teams" (
  "skill_id" text NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
  "team_id" text NOT NULL REFERENCES "teams"("id") ON DELETE CASCADE,
  CONSTRAINT "skill_teams_skill_id_team_id_pk" PRIMARY KEY ("skill_id", "team_id")
);
--> statement-breakpoint
CREATE TABLE "skill_agents" (
  "skill_id" text NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
  "agent_id" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
  CONSTRAINT "skill_agents_skill_id_agent_id_pk" PRIMARY KEY ("skill_id", "agent_id")
);
--> statement-breakpoint
CREATE TABLE "skill_files" (
  "id" text PRIMARY KEY NOT NULL,
  "skill_id" text NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "content" bytea NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "skill_files_skill_name_unique" UNIQUE ("skill_id", "name"),
  CONSTRAINT "skill_files_content_size_check" CHECK (octet_length("content") <= 10485760)
);
