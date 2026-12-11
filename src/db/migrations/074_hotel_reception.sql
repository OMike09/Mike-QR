CREATE TABLE hotel_guests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 phone text NOT NULL CHECK(phone ~ '^\+?[0-9]{8,15}$'),
 email text NOT NULL DEFAULT '' CHECK(length(email)<=254),
 notes text NOT NULL DEFAULT '' CHECK(length(notes)<=2000),
 UNIQUE(venue_id,phone), UNIQUE(id,venue_id)
);
ALTER TABLE hotel_room_schedule
 ADD COLUMN guest_id uuid,
 ADD COLUMN guests_count integer NOT NULL DEFAULT 1 CHECK(guests_count BETWEEN 1 AND 100),
 ADD COLUMN guest_requests text NOT NULL DEFAULT '' CHECK(length(guest_requests)<=1000),
 ADD COLUMN checked_in_at timestamptz,
 ADD COLUMN checked_out_at timestamptz,
 ADD CONSTRAINT hotel_guest_scope FOREIGN KEY(guest_id,venue_id) REFERENCES hotel_guests(id,venue_id),
 ADD CONSTRAINT hotel_arrival_departure CHECK (checked_out_at IS NULL OR (checked_in_at IS NOT NULL AND checked_out_at>=checked_in_at));
CREATE INDEX hotel_stays_by_guest ON hotel_room_schedule(guest_id,starts_at DESC);
