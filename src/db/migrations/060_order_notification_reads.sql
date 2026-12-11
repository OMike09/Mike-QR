-- Les commandes sont la source durable des alertes. La lecture est propre au compte.
CREATE TABLE order_notification_reads (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 read_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,order_id)
);
