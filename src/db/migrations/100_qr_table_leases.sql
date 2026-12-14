CREATE TABLE qr_table_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 connection_limit integer NOT NULL DEFAULT 1 CHECK(connection_limit BETWEEN 1 AND 20)
);
INSERT INTO qr_table_policy(singleton) VALUES(true);
CREATE TABLE qr_table_leases (
 service_point_id uuid NOT NULL REFERENCES service_points(id) ON DELETE CASCADE,
 visitor_hash text NOT NULL,
 expires_at timestamptz NOT NULL,
 released_order_key text,
 replay_until timestamptz,
 PRIMARY KEY(service_point_id,visitor_hash)
);
CREATE INDEX qr_table_leases_expiry ON qr_table_leases(expires_at);
