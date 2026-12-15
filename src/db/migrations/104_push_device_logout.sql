ALTER TABLE order_push_subscriptions ADD COLUMN device_hash text;
CREATE INDEX order_push_device_hash ON order_push_subscriptions(device_hash) WHERE device_hash IS NOT NULL;
