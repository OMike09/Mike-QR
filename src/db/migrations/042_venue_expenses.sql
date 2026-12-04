CREATE TABLE venue_expenses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id),
 actor_id uuid NOT NULL REFERENCES users(id), category text NOT NULL CHECK(char_length(category) BETWEEN 1 AND 80),
 description text NOT NULL CHECK(char_length(description) BETWEEN 1 AND 500), beneficiary text NOT NULL DEFAULT '',
 amount_xof bigint NOT NULL CHECK(amount_xof BETWEEN 1 AND 1000000000), incurred_on date NOT NULL,
 client_key uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(venue_id,actor_id,client_key)
);
CREATE INDEX venue_expenses_period ON venue_expenses(venue_id,incurred_on DESC);
