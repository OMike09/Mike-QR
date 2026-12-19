-- Isolé des orders, payments, gift_campaigns et gift_draws.
CREATE TABLE feexpay_sandbox_pilot (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 description text UNIQUE NOT NULL CHECK (description ~ '^klean-[0-9a-f]{24}$'),
 reference text UNIQUE,
 status text NOT NULL DEFAULT 'SENDING' CHECK (status IN ('SENDING','UNKNOWN','PENDING','FAILED','MISMATCH','CONFIRMED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (status NOT IN ('PENDING','FAILED','MISMATCH','CONFIRMED') OR reference IS NOT NULL)
);
