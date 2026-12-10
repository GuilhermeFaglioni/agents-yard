ALTER TABLE "routines" ADD COLUMN "channel_display" text DEFAULT 'hidden' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "channel_display" text DEFAULT 'hidden' NOT NULL;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_channel_display_check" CHECK ("routines"."channel_display" in ('running', 'done', 'message', 'hidden'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_channel_display_check" CHECK ("tasks"."channel_display" in ('running', 'done', 'message', 'hidden'));
--> statement-breakpoint
UPDATE "tasks" SET "channel_display" = 'running';
