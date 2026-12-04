ALTER TABLE venue_expenses ADD COLUMN document_image text NOT NULL DEFAULT '' CHECK (octet_length(document_image)<=140000);
