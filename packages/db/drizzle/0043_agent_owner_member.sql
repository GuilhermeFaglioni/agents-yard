ALTER TABLE "members" ADD CONSTRAINT "members_id_org_unique" UNIQUE ("id", "org_id");--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "owner_member_id" text;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_owner_member_org_fk" FOREIGN KEY ("owner_member_id", "org_id") REFERENCES "members"("id", "org_id");
