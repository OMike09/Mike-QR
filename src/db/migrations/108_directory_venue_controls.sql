INSERT INTO venue_types(code,label,profile,registration_enabled)
VALUES ('plein_air','Plein air','food_service',true)
ON CONFLICT(code) DO NOTHING;
ALTER TABLE venues ADD COLUMN hotel_directory_state text NOT NULL DEFAULT 'enabled'
  CHECK (hotel_directory_state IN ('enabled','hidden','disabled'));
ALTER TABLE venues ADD COLUMN hotel_directory_revision integer NOT NULL DEFAULT 0;
ALTER TABLE hotel_directory_test_passes ADD COLUMN source_revision integer NOT NULL DEFAULT 0;
