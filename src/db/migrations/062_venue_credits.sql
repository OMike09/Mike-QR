CREATE TABLE venue_credits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id),
 customer text NOT NULL CHECK(length(customer) BETWEEN 2 AND 120), phone text NOT NULL DEFAULT '',
 amount_xof bigint NOT NULL CHECK(amount_xof BETWEEN 1 AND 1000000000), due_on date, note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL REFERENCES users(id), request_key uuid NOT NULL,
 UNIQUE(venue_id,request_key), UNIQUE(venue_id,id)
);
CREATE INDEX venue_credits_recent ON venue_credits(venue_id,created_at DESC);
CREATE TABLE venue_credit_items (
 credit_id uuid NOT NULL REFERENCES venue_credits(id), line integer NOT NULL,
 product_id uuid REFERENCES products(id), name text NOT NULL, category text NOT NULL DEFAULT '', quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 unit_xof bigint NOT NULL CHECK(unit_xof>=0), PRIMARY KEY(credit_id,line)
);
CREATE TABLE venue_credit_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL, credit_id uuid NOT NULL,
 amount_xof bigint NOT NULL CHECK(amount_xof>0), method text NOT NULL CHECK(method IN ('cash','mobile_money','card','transfer','other')),
 actor_id uuid NOT NULL REFERENCES users(id), received_at timestamptz NOT NULL DEFAULT now(), request_key uuid NOT NULL,
 UNIQUE(venue_id,request_key), FOREIGN KEY(venue_id,credit_id) REFERENCES venue_credits(venue_id,id)
);
CREATE INDEX venue_credit_payments_credit ON venue_credit_payments(credit_id);
CREATE INDEX venue_credit_payments_period ON venue_credit_payments(venue_id,received_at);
CREATE TABLE venue_credit_permissions (
 venue_id uuid NOT NULL REFERENCES venues(id), user_id uuid NOT NULL REFERENCES users(id),
 view_allowed boolean NOT NULL DEFAULT false, create_allowed boolean NOT NULL DEFAULT false, pay_allowed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(venue_id,user_id)
);
