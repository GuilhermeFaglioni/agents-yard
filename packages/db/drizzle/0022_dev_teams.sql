ALTER TABLE "teams" ADD COLUMN "kind" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "env_instructions" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "repo_url" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "base_branch" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "git_credential_cli_id" text;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_git_credential_cli_id_cli_tools_id_fk" FOREIGN KEY ("git_credential_cli_id") REFERENCES "public"."cli_tools"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_kind_check" CHECK ("teams"."kind" in ('general', 'dev'));
