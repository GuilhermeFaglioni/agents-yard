ALTER TABLE agents ADD COLUMN default_follow_up text NOT NULL DEFAULT 'live';
--> statement-breakpoint
ALTER TABLE agents ADD COLUMN default_follow_up_interval integer NOT NULL DEFAULT 15;
--> statement-breakpoint
ALTER TABLE agents ADD CONSTRAINT agents_default_follow_up_check CHECK (default_follow_up IN ('live', 'checkups', 'result_only'));
--> statement-breakpoint
ALTER TABLE agents ADD CONSTRAINT agents_default_follow_up_interval_check CHECK (default_follow_up_interval IN (5, 15, 30, 60));
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN follow_up text NOT NULL DEFAULT 'live';
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN follow_up_interval integer NOT NULL DEFAULT 15;
--> statement-breakpoint
ALTER TABLE tasks ADD CONSTRAINT tasks_follow_up_check CHECK (follow_up IN ('live', 'checkups', 'result_only'));
--> statement-breakpoint
ALTER TABLE tasks ADD CONSTRAINT tasks_follow_up_interval_check CHECK (follow_up_interval IN (5, 15, 30, 60));
