CREATE TABLE hotel_room_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES venues(id),
 stay_id uuid NOT NULL REFERENCES hotel_room_schedule(id),
 room_id uuid NOT NULL,
 message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 500),
 kind text NOT NULL CHECK (kind IN ('towels','cleaning','assistance','other')),
 client_key uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 done_at timestamptz,
 done_by uuid REFERENCES users(id),
 FOREIGN KEY(room_id,venue_id) REFERENCES hotel_rooms(id,venue_id),
 UNIQUE(stay_id,client_key)
);
CREATE INDEX hotel_room_requests_inbox_idx ON hotel_room_requests(venue_id,created_at DESC) WHERE done_at IS NULL;
