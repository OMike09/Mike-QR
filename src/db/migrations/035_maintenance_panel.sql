ALTER TABLE maintenance_windows ADD COLUMN panel jsonb NOT NULL DEFAULT '{}'::jsonb;
