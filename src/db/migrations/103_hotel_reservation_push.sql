ALTER TABLE order_push_subscriptions
 ADD COLUMN orders_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN hotel_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN hotel_since timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN last_hotel_at timestamptz;
