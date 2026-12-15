ALTER TABLE hotel_directory_access_codes
 ADD COLUMN disabled_at timestamptz,
 ADD COLUMN disabled_by uuid REFERENCES users(id),
 ADD CONSTRAINT hotel_directory_code_terminal_state CHECK (disabled_at IS NULL OR used_at IS NULL);
