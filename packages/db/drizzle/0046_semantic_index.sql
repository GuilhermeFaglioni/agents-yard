CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "semantic_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"chunk" integer DEFAULT 0 NOT NULL,
	"channel_id" text,
	"agent_id" text,
	"team_id" text,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"embedder" text NOT NULL,
	"embedding" vector(256) NOT NULL,
	"source_created_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semantic_chunks_source_unique" UNIQUE("embedder","source_kind","source_id","chunk"),
	CONSTRAINT "semantic_chunks_kind_check" CHECK ("semantic_chunks"."source_kind" in ('message', 'run_summary', 'rule', 'agent_memory', 'team_memory')),
	CONSTRAINT "semantic_chunks_chunk_check" CHECK ("semantic_chunks"."chunk" >= 0),
	CONSTRAINT "semantic_chunks_content_length_check" CHECK (char_length("semantic_chunks"."content") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "semantic_chunks" ADD CONSTRAINT "semantic_chunks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semantic_chunks" ADD CONSTRAINT "semantic_chunks_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semantic_chunks" ADD CONSTRAINT "semantic_chunks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semantic_chunks" ADD CONSTRAINT "semantic_chunks_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "semantic_chunks_embedding_hnsw" ON "semantic_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "semantic_chunks_org_kind_idx" ON "semantic_chunks" USING btree ("org_id","source_kind");--> statement-breakpoint
CREATE INDEX "semantic_chunks_channel_idx" ON "semantic_chunks" USING btree ("channel_id");
