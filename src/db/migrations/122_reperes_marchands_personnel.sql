ALTER TABLE venues ADD COLUMN IF NOT EXISTS merchant_lookup_code text;
CREATE UNIQUE INDEX IF NOT EXISTS venues_merchant_lookup_code_uq ON venues(merchant_lookup_code);
CREATE OR REPLACE FUNCTION md_merchant_lookup_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE alphabet text:='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; prefix text; suffix text; bytes bytea; i int;
BEGIN
 IF TG_OP='UPDATE' AND OLD.merchant_lookup_code IS NOT NULL THEN NEW.merchant_lookup_code:=OLD.merchant_lookup_code;RETURN NEW;END IF;
 prefix:=CASE NEW.venue_type WHEN 'hotel' THEN 'HT' WHEN 'bar' THEN 'BR' WHEN 'maquis' THEN 'BR' WHEN 'restaurant' THEN 'RT' WHEN 'fast_food' THEN 'RT' ELSE 'ET' END;
 PERFORM pg_advisory_xact_lock(733122,1);
 LOOP
  bytes:=decode(replace(gen_random_uuid()::text,'-',''),'hex');suffix:='';
  FOR i IN 8..15 LOOP suffix:=suffix||substr(alphabet,(get_byte(bytes,i)%36)+1,1);END LOOP;
  EXIT WHEN suffix ~ '[A-Z]' AND suffix ~ '[0-9]' AND NOT EXISTS(SELECT 1 FROM venues WHERE merchant_lookup_code='MCH-'||prefix||suffix);
 END LOOP;
 NEW.merchant_lookup_code:='MCH-'||prefix||suffix;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS md_merchant_lookup_code_trg ON venues;
CREATE TRIGGER md_merchant_lookup_code_trg BEFORE INSERT OR UPDATE OF merchant_lookup_code ON venues FOR EACH ROW EXECUTE FUNCTION md_merchant_lookup_code();
UPDATE venues SET merchant_lookup_code=NULL WHERE merchant_lookup_code IS NULL;
ALTER TABLE venues ALTER COLUMN merchant_lookup_code SET NOT NULL;
-- Les comptes déjà présents restent utilisables. Le marchand attribue leurs numéros manuellement.
CREATE OR REPLACE FUNCTION md_check_employee_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.role_code NOT IN ('waiter','waitress') OR NEW.status='removed' THEN RETURN NEW; END IF;
 IF NEW.employee_code !~ '^[0-9]{1,6}$' OR NEW.employee_code ~ '^0+$' THEN
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Attribuez un numéro positif au serveur ou à la serveuse (1 à 6 chiffres).';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.venue_id::text,733));
 IF EXISTS(SELECT 1 FROM venue_members m WHERE m.venue_id=NEW.venue_id AND m.id IS DISTINCT FROM NEW.id AND m.role_code IN ('waiter','waitress') AND m.status<>'removed' AND ltrim(m.employee_code,'0')=ltrim(NEW.employee_code,'0')) THEN
  RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Ce numéro de serveur est déjà attribué dans cet établissement.';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS md_check_employee_number_trg ON venue_members;
CREATE TRIGGER md_check_employee_number_trg BEFORE INSERT OR UPDATE OF employee_code,role_code ON venue_members FOR EACH ROW EXECUTE FUNCTION md_check_employee_number();
