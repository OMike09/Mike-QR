CREATE TABLE venue_cash_visibility (
 venue_id uuid PRIMARY KEY REFERENCES venues(id), daily_visible boolean NOT NULL, total_visible boolean NOT NULL
);
CREATE TABLE venue_cash_grants (
 venue_id uuid NOT NULL REFERENCES venues(id), user_id uuid NOT NULL REFERENCES users(id),
 daily_allowed boolean NOT NULL,total_allowed boolean NOT NULL,PRIMARY KEY(venue_id,user_id)
);
