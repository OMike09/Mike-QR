CREATE TABLE hotel_services (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=2000),
 conditions text NOT NULL DEFAULT '' CHECK(length(conditions)<=1000),
 amount_xof integer NOT NULL CHECK(amount_xof>=0),
 active boolean NOT NULL DEFAULT true,
 UNIQUE(id,venue_id)
);
ALTER TABLE hotel_room_schedule ADD CONSTRAINT hotel_stay_venue_unique UNIQUE(id,venue_id);
CREATE TABLE hotel_stay_services (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL,
 stay_id uuid NOT NULL,
 service_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 name text NOT NULL,
 unit_xof integer NOT NULL CHECK(unit_xof>=0),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (stay_id,venue_id) REFERENCES hotel_room_schedule(id,venue_id),
 FOREIGN KEY (service_id,venue_id) REFERENCES hotel_services(id,venue_id),
 UNIQUE(stay_id,operation_id)
);
CREATE TABLE hotel_price_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
 category_id uuid,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('hourly','nightly')),
 starts_on date NOT NULL,
 ends_on date NOT NULL CHECK(ends_on>=starts_on),
 min_units integer NOT NULL CHECK(min_units BETWEEN 1 AND 366),
 weekend boolean NOT NULL DEFAULT false,
 adjustment_pct integer NOT NULL CHECK(adjustment_pct BETWEEN -100 AND 500),
 priority integer NOT NULL CHECK(priority BETWEEN 0 AND 100),
 created_at timestamptz NOT NULL DEFAULT now(),
 retired_at timestamptz,
 FOREIGN KEY(category_id,venue_id) REFERENCES hotel_room_categories(id,venue_id)
);
ALTER TABLE hotel_activities ADD COLUMN cancellation_terms text NOT NULL DEFAULT '' CHECK(length(cancellation_terms)<=2000);
ALTER TABLE hotel_room_schedule ADD COLUMN price_terms text NOT NULL DEFAULT '' CHECK(length(price_terms)<=2000);
