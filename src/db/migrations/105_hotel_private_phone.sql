CREATE TABLE hotel_reservation_private_phones (
 reservation_id uuid PRIMARY KEY REFERENCES hotel_room_schedule(id) ON DELETE CASCADE,
 phone text NOT NULL CHECK(char_length(phone) BETWEEN 8 AND 32)
);
CREATE TABLE hotel_phone_reauth_limits (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 window_start timestamptz NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 5)
);
