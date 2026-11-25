-- Follow-up columns are created by 0026_routines_due_dates (passo 9 · 01).
-- Kept as an idempotent no-op so the journal stays stable.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS default_follow_up text NOT NULL DEFAULT 'live';
--> statement-breakpoint
ALTER TABLE agents ADD COLUMN IF NOT EXISTS default_follow_up_interval integer NOT NULL DEFAULT 15;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS follow_up text NOT NULL DEFAULT 'live';
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS follow_up_interval integer NOT NULL DEFAULT 15;
