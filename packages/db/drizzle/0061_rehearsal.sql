-- Modo ensaio (GUI-53): flag em tarefas e execuções de workflow e o registro das escritas simuladas.
ALTER TABLE "tasks" ADD COLUMN "rehearsal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "rehearsal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "rehearsal_writes" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL REFERENCES "organizations"("id"),
	"task_id" text REFERENCES "tasks"("id"),
	"workflow_run_id" text REFERENCES "workflow_runs"("id"),
	"agent_run_id" text,
	"agent_id" text,
	"source" text NOT NULL,
	"tool" text NOT NULL,
	"summary" text NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rehearsal_writes_source_check" CHECK ("source" in ('tool', 'workflow_node'))
);--> statement-breakpoint
CREATE INDEX "rehearsal_writes_task_index" ON "rehearsal_writes" ("task_id", "created_at");--> statement-breakpoint
CREATE INDEX "rehearsal_writes_workflow_run_index" ON "rehearsal_writes" ("workflow_run_id", "created_at");
