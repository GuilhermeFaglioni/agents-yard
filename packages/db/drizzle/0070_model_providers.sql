-- Passo 15 · 02: provedores de IA por organização, quem usa cada um e a escolha de cada agente.
CREATE TABLE "model_providers" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"base_url" text,
	"model" text,
	"key_ciphertext" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_providers_org_name_unique" UNIQUE("org_id","name"),
	CONSTRAINT "model_providers_id_org_unique" UNIQUE("id","org_id"),
	CONSTRAINT "model_providers_kind_check" CHECK ("model_providers"."kind" in ('anthropic', 'claude_subscription', 'anthropic_compatible', 'openai_compatible', 'jev'))
);
--> statement-breakpoint
CREATE TABLE "model_settings" (
	"org_id" text PRIMARY KEY NOT NULL,
	"agent_provider_id" text,
	"decision_mode" text DEFAULT 'env' NOT NULL,
	"decision_provider_id" text,
	"decision_model" text,
	"decision_min_confidence" double precision DEFAULT 0.6 NOT NULL,
	"decision_timeout_ms" integer DEFAULT 4000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_settings_decision_check" CHECK ("model_settings"."decision_mode" in ('env', 'rules', 'provider') and ("model_settings"."decision_mode" = 'provider') = ("model_settings"."decision_provider_id" is not null)),
	CONSTRAINT "model_settings_confidence_check" CHECK ("model_settings"."decision_min_confidence" between 0 and 1),
	CONSTRAINT "model_settings_timeout_check" CHECK ("model_settings"."decision_timeout_ms" between 500 and 60000)
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "model_provider_mode" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "model_provider_id" text;--> statement-breakpoint
ALTER TABLE "model_providers" ADD CONSTRAINT "model_providers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_settings" ADD CONSTRAINT "model_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_settings" ADD CONSTRAINT "model_settings_agent_provider_org_fk" FOREIGN KEY ("agent_provider_id","org_id") REFERENCES "public"."model_providers"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_settings" ADD CONSTRAINT "model_settings_decision_provider_org_fk" FOREIGN KEY ("decision_provider_id","org_id") REFERENCES "public"."model_providers"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_model_provider_org_fk" FOREIGN KEY ("model_provider_id","org_id") REFERENCES "public"."model_providers"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_model_provider_check" CHECK ("agents"."model_provider_mode" in ('default', 'machine', 'provider') and ("agents"."model_provider_mode" = 'provider') = ("agents"."model_provider_id" is not null));
