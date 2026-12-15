-- Activer le module sans lancer de campagne et sans écraser un choix administratif.
ALTER TABLE venue_gift_controls ALTER COLUMN mode SET DEFAULT 'enabled';
INSERT INTO venue_gift_controls(venue_id,mode)
SELECT id,'enabled' FROM venues
WHERE status='active' AND deleted_at IS NULL AND venue_type IN ('maquis','bar','restaurant','plein_air','hotel')
ON CONFLICT(venue_id) DO NOTHING;

CREATE FUNCTION gift_enable_new_venue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='active' AND NEW.deleted_at IS NULL AND NEW.venue_type IN ('maquis','bar','restaurant','plein_air','hotel') THEN
  INSERT INTO venue_gift_controls(venue_id,mode) VALUES(NEW.id,'enabled') ON CONFLICT(venue_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gift_enable_on_venue_activation AFTER INSERT OR UPDATE OF status,venue_type,deleted_at ON venues FOR EACH ROW EXECUTE FUNCTION gift_enable_new_venue();
