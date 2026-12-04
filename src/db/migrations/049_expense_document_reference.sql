ALTER TABLE venue_expenses ADD COLUMN document_reference text NOT NULL DEFAULT ''
  CHECK (char_length(document_reference) <= 200);
