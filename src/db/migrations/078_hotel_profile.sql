ALTER TABLE hotel_activities
 ADD COLUMN public_name text NOT NULL DEFAULT '' CHECK(length(public_name)<=120),
 ADD COLUMN presentation text NOT NULL DEFAULT '' CHECK(length(presentation)<=3000),
 ADD COLUMN public_address text NOT NULL DEFAULT '' CHECK(length(public_address)<=300),
 ADD COLUMN public_phone text NOT NULL DEFAULT '' CHECK(length(public_phone)<=32),
 ADD COLUMN latitude numeric(9,6) CHECK(latitude BETWEEN -90 AND 90),
 ADD COLUMN longitude numeric(9,6) CHECK(longitude BETWEEN -180 AND 180),
 ADD COLUMN photo_1 uuid REFERENCES media(id),
 ADD COLUMN photo_2 uuid REFERENCES media(id),
 ADD CHECK((latitude IS NULL)=(longitude IS NULL));
ALTER TABLE hotel_rooms
 ADD COLUMN beds integer NOT NULL DEFAULT 1 CHECK(beds BETWEEN 1 AND 100),
 ADD COLUMN room_terms text NOT NULL DEFAULT '' CHECK(length(room_terms)<=1500);
