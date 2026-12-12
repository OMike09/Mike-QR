ALTER TABLE hotel_rooms ADD COLUMN room_number text CHECK (length(btrim(room_number)) BETWEEN 1 AND 24);
CREATE UNIQUE INDEX hotel_rooms_number_active_unique ON hotel_rooms (venue_id, lower(btrim(room_number))) WHERE archived_at IS NULL AND room_number IS NOT NULL;
