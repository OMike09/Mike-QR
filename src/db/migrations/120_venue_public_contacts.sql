ALTER TABLE venues ADD COLUMN public_contacts jsonb NOT NULL DEFAULT '{}'::jsonb;
