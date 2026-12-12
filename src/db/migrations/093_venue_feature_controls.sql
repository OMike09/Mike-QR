CREATE TABLE venue_feature_controls (
 venue_id uuid NOT NULL REFERENCES venues(id),
 feature text NOT NULL CHECK(feature IN ('orders','tables','catalog','credits','hotel_reservations')),
 admin_disabled boolean NOT NULL DEFAULT false,
 staff_hidden boolean NOT NULL DEFAULT false,
 PRIMARY KEY(venue_id,feature)
);
