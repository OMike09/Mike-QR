ALTER TABLE hotel_room_schedule ADD COLUMN gate_disabled boolean NOT NULL DEFAULT false;

-- Préserver le caractère désactivé après une arrivée ou une occupation déjà en cours.
UPDATE hotel_room_schedule s SET gate_disabled=true
FROM hotel_rooms r
WHERE r.id=s.room_id AND r.venue_id=s.venue_id AND s.kind<>'block' AND s.state='confirmed'
  AND s.checked_out_at IS NULL AND (s.checked_in_at IS NOT NULL
    OR (r.state='occupied' AND s.starts_at<=now() AND s.ends_at>now()));

CREATE FUNCTION hotel_disable_gate_on_arrival() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.checked_in_at IS NOT NULL AND OLD.checked_in_at IS NULL THEN NEW.gate_disabled:=true; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER hotel_disable_gate_on_arrival BEFORE UPDATE OF checked_in_at ON hotel_room_schedule
FOR EACH ROW EXECUTE FUNCTION hotel_disable_gate_on_arrival();

CREATE FUNCTION hotel_disable_gate_on_occupation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='occupied' AND OLD.state IS DISTINCT FROM NEW.state THEN
  UPDATE hotel_room_schedule SET gate_disabled=true
   WHERE room_id=NEW.id AND venue_id=NEW.venue_id AND kind<>'block' AND state='confirmed'
    AND checked_out_at IS NULL AND (checked_in_at IS NOT NULL OR (starts_at<=now() AND ends_at>now()));
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER hotel_disable_gate_on_occupation AFTER UPDATE OF state ON hotel_rooms
FOR EACH ROW EXECUTE FUNCTION hotel_disable_gate_on_occupation();
