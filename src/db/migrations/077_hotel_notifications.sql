CREATE TABLE hotel_notification_reads (
 venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
 user_id uuid NOT NULL REFERENCES users(id),
 event_key text NOT NULL CHECK(length(event_key) BETWEEN 1 AND 128),
 read_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(venue_id,user_id,event_key)
);
