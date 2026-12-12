CREATE TABLE venue_manual_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES venues(id),
 recorded_by uuid NOT NULL REFERENCES users(id),
 reference varchar(80) NOT NULL,
 amount_xof integer NOT NULL CHECK (amount_xof BETWEEN 1 AND 1000000000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (venue_id, reference)
);
CREATE INDEX venue_manual_receipts_recent_idx ON venue_manual_receipts(venue_id,created_at DESC);
