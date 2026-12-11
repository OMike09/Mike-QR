CREATE TABLE hotel_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 stay_id uuid NOT NULL UNIQUE REFERENCES hotel_room_schedule(id),
 number text NOT NULL UNIQUE,
 issued_at timestamptz NOT NULL DEFAULT now(),
 issued_by uuid NOT NULL REFERENCES users(id),
 snapshot jsonb NOT NULL
);
CREATE TABLE hotel_guest_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 stay_id uuid NOT NULL REFERENCES hotel_room_schedule(id),
 author_kind text NOT NULL CHECK(author_kind IN ('guest','hotel')),
 author_id uuid REFERENCES users(id),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hotel_message_stay ON hotel_guest_messages(stay_id,created_at);
ALTER TABLE hotel_activities ADD COLUMN confirmation_hours integer NOT NULL DEFAULT 24 CHECK(confirmation_hours BETWEEN 1 AND 168);
ALTER TABLE hotel_room_schedule ADD COLUMN confirm_by timestamptz;
UPDATE hotel_room_schedule SET confirm_by=LEAST(starts_at,created_at+interval '24 hours') WHERE state='pending';
