-- GUI-61: rascunhos de workflow propostos pelo bot do workspace (escrita à mão, sem snapshot).
-- 0061–0064 ficam para a GUI-53 (modo ensaio), que corre em paralelo.
CREATE TABLE "workflow_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"workflow_id" text,
	"base_version_id" text,
	"name" text NOT NULL,
	"request" text NOT NULL,
	"definition" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"proposed_by_agent_id" text,
	"channel_id" text,
	"published_version_id" text,
	"decided_by_member_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "workflow_drafts_status_check" CHECK ("workflow_drafts"."status" in ('pending', 'published', 'discarded')),
	CONSTRAINT "workflow_drafts_name_length_check" CHECK (char_length("workflow_drafts"."name") between 1 and 120),
	CONSTRAINT "workflow_drafts_request_length_check" CHECK (char_length("workflow_drafts"."request") between 1 and 4000)
);
--> statement-breakpoint
ALTER TABLE "workflow_drafts" ADD CONSTRAINT "workflow_drafts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_drafts" ADD CONSTRAINT "workflow_drafts_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_drafts" ADD CONSTRAINT "workflow_drafts_base_version_id_workflow_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."workflow_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_drafts" ADD CONSTRAINT "workflow_drafts_proposed_by_agent_id_agents_id_fk" FOREIGN KEY ("proposed_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workflow_drafts_org_status_idx" ON "workflow_drafts" USING btree ("org_id","status","created_at");
