ALTER TABLE hotel_directory_preparation ADD COLUMN enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE hotel_activities ADD COLUMN directory_type text NOT NULL DEFAULT 'hotel'
 CHECK (directory_type IN ('hotel','residence'));
CREATE TABLE hotel_directory_test_passes (
 token_hash text PRIMARY KEY,
 source_venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
 revision bigint NOT NULL,
 expires_at timestamptz NOT NULL,
 used_at timestamptz
);
CREATE INDEX hotel_directory_test_passes_expiration ON hotel_directory_test_passes(expires_at);
