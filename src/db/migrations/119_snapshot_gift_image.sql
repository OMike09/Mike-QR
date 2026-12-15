ALTER TABLE gift_draws ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries(id) ON DELETE SET NULL;
UPDATE gift_draws d SET gallery_entry_id=c.gallery_entry_id FROM gift_campaigns c
 WHERE d.campaign_id=c.id AND d.code IS NOT NULL AND c.gallery_entry_id IS NOT NULL;
CREATE INDEX gift_draws_gallery_idx ON gift_draws(gallery_entry_id) WHERE gallery_entry_id IS NOT NULL;
CREATE FUNCTION snapshot_gift_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.code IS NOT NULL THEN
  SELECT gallery_entry_id INTO NEW.gallery_entry_id FROM gift_campaigns WHERE id=NEW.campaign_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gift_draw_image_snapshot BEFORE INSERT ON gift_draws FOR EACH ROW EXECUTE FUNCTION snapshot_gift_image();
