ALTER TABLE "mcp_servers" ADD COLUMN "preset_key" text;
--> statement-breakpoint
ALTER TABLE "cli_tools" ADD COLUMN "preset_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_servers_org_preset_key_unique" ON "mcp_servers" USING btree ("org_id","preset_key") WHERE "preset_key" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "cli_tools_org_preset_key_unique" ON "cli_tools" USING btree ("org_id","preset_key") WHERE "preset_key" is not null;
