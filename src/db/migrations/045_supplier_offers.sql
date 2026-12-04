CREATE TABLE supplier_offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id), product_id uuid NOT NULL REFERENCES products(id),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100000), target_price bigint CHECK(target_price BETWEEN 0 AND 1000000000),
 delivery_place text NOT NULL, details text NOT NULL DEFAULT '', delivery_on date NOT NULL, deadline date NOT NULL CHECK(deadline<=delivery_on),
 status text NOT NULL CHECK(status IN ('draft','published','selected','closed','cancelled')), created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), purchase_order_id uuid UNIQUE REFERENCES purchase_orders(id)
);
CREATE INDEX supplier_offers_venue ON supplier_offers(venue_id,created_at DESC);
CREATE TABLE supplier_offer_replies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), offer_id uuid NOT NULL REFERENCES supplier_offers(id), supplier_id uuid NOT NULL REFERENCES venue_suppliers(id),
 user_id uuid NOT NULL REFERENCES users(id), quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100000),
 unit_cost_xof bigint NOT NULL CHECK(unit_cost_xof BETWEEN 0 AND 1000000000), delivery_on date NOT NULL, note text NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(offer_id,user_id)
);
