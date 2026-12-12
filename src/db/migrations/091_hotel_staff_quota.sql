ALTER TABLE venues ADD COLUMN max_hotel_staff integer DEFAULT 50 CHECK (max_hotel_staff BETWEEN 0 AND 500);
