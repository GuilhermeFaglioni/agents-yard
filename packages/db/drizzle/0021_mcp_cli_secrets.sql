CREATE TABLE "agent_cli_tools" (
	"agent_id" text NOT NULL,
	"cli_tool_id" text NOT NULL,
	CONSTRAINT "agent_cli_tools_agent_id_cli_tool_id_pk" PRIMARY KEY("agent_id","cli_tool_id")
);
--> statement-breakpoint
CREATE TABLE "agent_mcp_servers" (
	"agent_id" text NOT NULL,
	"mcp_server_id" text NOT NULL,
	CONSTRAINT "agent_mcp_servers_agent_id_mcp_server_id_pk" PRIMARY KEY("agent_id","mcp_server_id")
);
--> statement-breakpoint
CREATE TABLE "cli_tool_machine_status" (
	"cli_tool_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"availability" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cli_tool_machine_status_cli_tool_id_machine_id_pk" PRIMARY KEY("cli_tool_id","machine_id"),
	CONSTRAINT "cli_tool_machine_status_availability_check" CHECK ("cli_tool_machine_status"."availability" in ('installed', 'missing'))
);
--> statement-breakpoint
CREATE TABLE "cli_tools" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"command" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"env_ciphertext" text,
	"trusted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cli_tools_org_name_unique" UNIQUE("org_id","name")
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"mcp_server_id" text NOT NULL,
	"member_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"pkce_verifier_ciphertext" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_attempts_state_hash_unique" UNIQUE("state_hash")
);
--> statement-breakpoint
CREATE TABLE "mcp_servers" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"transport" text NOT NULL,
	"trusted" boolean DEFAULT false NOT NULL,
	"auth" text DEFAULT 'none' NOT NULL,
	"url" text,
	"headers_ciphertext" text,
	"command" text,
	"args" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"env_ciphertext" text,
	"oauth_status" text DEFAULT 'disconnected' NOT NULL,
	"oauth_client_id" text,
	"oauth_client_secret_ciphertext" text,
	"oauth_access_token_ciphertext" text,
	"oauth_refresh_token_ciphertext" text,
	"oauth_expires_at" timestamp with time zone,
	"oauth_issuer" text,
	"oauth_resource" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_servers_org_name_unique" UNIQUE("org_id","name"),
	CONSTRAINT "mcp_servers_transport_check" CHECK ("mcp_servers"."transport" in ('http', 'stdio')),
	CONSTRAINT "mcp_servers_auth_check" CHECK ("mcp_servers"."auth" in ('none', 'header', 'oauth')),
	CONSTRAINT "mcp_servers_oauth_status_check" CHECK ("mcp_servers"."oauth_status" in ('disconnected', 'pending', 'connected', 'expired'))
);
--> statement-breakpoint
ALTER TABLE "agent_cli_tools" ADD CONSTRAINT "agent_cli_tools_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_cli_tools" ADD CONSTRAINT "agent_cli_tools_cli_tool_id_cli_tools_id_fk" FOREIGN KEY ("cli_tool_id") REFERENCES "public"."cli_tools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_servers" ADD CONSTRAINT "agent_mcp_servers_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_mcp_servers" ADD CONSTRAINT "agent_mcp_servers_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cli_tool_machine_status" ADD CONSTRAINT "cli_tool_machine_status_cli_tool_id_cli_tools_id_fk" FOREIGN KEY ("cli_tool_id") REFERENCES "public"."cli_tools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cli_tool_machine_status" ADD CONSTRAINT "cli_tool_machine_status_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cli_tools" ADD CONSTRAINT "cli_tools_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_attempts" ADD CONSTRAINT "mcp_oauth_attempts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_attempts" ADD CONSTRAINT "mcp_oauth_attempts_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_attempts" ADD CONSTRAINT "mcp_oauth_attempts_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;