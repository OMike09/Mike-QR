CREATE TABLE consignment_withdrawal_attempts (
 venue_id uuid NOT NULL REFERENCES venues(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 5),
 reset_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (venue_id, actor_id)
);
