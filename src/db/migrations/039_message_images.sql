ALTER TABLE internal_messages ADD COLUMN image text NOT NULL DEFAULT '' CHECK (char_length(image) <= 140000);
