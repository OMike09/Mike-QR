CREATE TABLE order_tracking_replay_tokens (
 token_hash text PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES order_tracking_tokens(order_id) ON DELETE CASCADE
);
CREATE INDEX order_tracking_replay_order ON order_tracking_replay_tokens(order_id);
