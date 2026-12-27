-- Passo 15 · 04: assinatura ChatGPT conectada por computador.
ALTER TABLE "machines"
  ADD CONSTRAINT "machines_id_org_unique" UNIQUE ("id", "org_id");
--> statement-breakpoint
ALTER TABLE "model_providers" DROP CONSTRAINT "model_providers_kind_check";
--> statement-breakpoint
ALTER TABLE "model_providers"
  ADD CONSTRAINT "model_providers_kind_check"
  CHECK ("model_providers"."kind" in ('anthropic', 'claude_subscription', 'anthropic_compatible', 'openai_compatible', 'jev', 'chatgpt_subscription'));
--> statement-breakpoint
CREATE TABLE "model_provider_logins" (
	"provider_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"org_id" text NOT NULL,
	"status" text NOT NULL,
	"email" text,
	"plan" text,
	"message" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_provider_logins_provider_id_machine_id_pk" PRIMARY KEY("provider_id","machine_id"),
	CONSTRAINT "model_provider_logins_status_check" CHECK ("model_provider_logins"."status" in ('connected', 'disconnected', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "model_provider_logins"
  ADD CONSTRAINT "model_provider_logins_provider_org_fk"
  FOREIGN KEY ("provider_id", "org_id")
  REFERENCES "public"."model_providers"("id", "org_id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_provider_logins"
  ADD CONSTRAINT "model_provider_logins_machine_org_fk"
  FOREIGN KEY ("machine_id", "org_id")
  REFERENCES "public"."machines"("id", "org_id")
  ON DELETE cascade ON UPDATE no action;
