CREATE TABLE "git_worktree_cleanups" (
	"org_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"team_id" text NOT NULL,
	"root_task_id" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_worktree_cleanups_org_id_team_id_root_task_id_pk" PRIMARY KEY("org_id","team_id","root_task_id")
);
--> statement-breakpoint
ALTER TABLE "git_worktree_cleanups" ADD CONSTRAINT "git_worktree_cleanups_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "git_worktree_cleanups" ADD CONSTRAINT "git_worktree_cleanups_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;