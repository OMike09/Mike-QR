ALTER TABLE hotel_room_requests DROP CONSTRAINT hotel_room_requests_kind_check;
ALTER TABLE hotel_room_requests ADD CONSTRAINT hotel_room_requests_kind_check CHECK (kind IN ('towels','cleaning','assistance','other','extension'));
ALTER TABLE hotel_room_requests ADD COLUMN departure_date date, ADD COLUMN quoted_extra_xof integer;
ALTER TABLE hotel_room_requests ADD CHECK ((kind='extension' AND departure_date IS NOT NULL AND quoted_extra_xof>=0 AND quoted_extra_xof IS NOT NULL) OR (kind<>'extension' AND departure_date IS NULL AND quoted_extra_xof IS NULL));
CREATE UNIQUE INDEX hotel_extension_pending ON hotel_room_requests(stay_id) WHERE kind='extension' AND done_at IS NULL;
ALTER TABLE hotel_room_requests ADD COLUMN extension_decision text CHECK(extension_decision IN ('accepted','declined'));
