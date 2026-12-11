CREATE TABLE venue_menu_popularity (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 mode text NOT NULL CHECK(mode IN ('automatic','manual')),
 period integer NOT NULL CHECK(period IN (0,7,30,90)),
 top_count integer NOT NULL CHECK(top_count IN (10,15,20)),
 product_ids uuid[] NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_receipts_popularity ON cash_receipts(venue_id,received_at,order_id);
