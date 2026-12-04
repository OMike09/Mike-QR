CREATE TABLE order_push_subscriptions (
 endpoint text PRIMARY KEY CHECK(char_length(endpoint)<=2048),
 session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
 keys jsonb NOT NULL,
 last_count integer,
 last_order_id uuid,
 last_order_at timestamptz,
 checked_at timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE INDEX order_push_due ON order_push_subscriptions(checked_at);
CREATE INDEX order_push_session ON order_push_subscriptions(session_id);
