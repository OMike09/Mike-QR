ALTER TABLE orders ADD COLUMN hotel_room_id uuid;
ALTER TABLE orders ADD CONSTRAINT orders_hotel_room_fk FOREIGN KEY (hotel_room_id,venue_id) REFERENCES hotel_rooms(id,venue_id);
ALTER TABLE orders ADD CONSTRAINT orders_hotel_room_not_table CHECK (hotel_room_id IS NULL OR service_point_id IS NULL);
