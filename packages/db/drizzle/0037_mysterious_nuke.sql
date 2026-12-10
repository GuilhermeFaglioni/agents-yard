ALTER TABLE "channels" DROP CONSTRAINT "channels_org_name_unique";--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "channels_org_name_active_unique" ON "channels" USING btree ("org_id","name") WHERE "channels"."deleted_at" is null;