ALTER TABLE venues ADD COLUMN cover_signature text NOT NULL DEFAULT '' CHECK (char_length(cover_signature)<=120);
ALTER TABLE qr_codes ADD COLUMN blocked_at timestamptz;
ALTER TABLE hotel_rooms ADD COLUMN service_qr_token uuid UNIQUE, ADD COLUMN service_qr_state text NOT NULL DEFAULT 'active' CHECK (service_qr_state IN ('active','blocked','deleted'));
UPDATE qr_gallery_blobs b SET published_at=now() WHERE b.published_at IS NULL
 AND EXISTS(SELECT 1 FROM qr_gallery_entries e WHERE e.blob_id=b.id AND e.state='published');
ALTER TABLE hotel_activities ADD COLUMN arrival_qr_token uuid, ADD COLUMN arrival_qr_state text NOT NULL DEFAULT 'active' CHECK (arrival_qr_state IN ('active','blocked','deleted'));
