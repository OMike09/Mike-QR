-- Réservations persistantes : un code n'est jamais réattribué, même après suppression d'une commande.
CREATE TABLE order_public_codes (code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{8}$' AND code ~ '[A-Z]' AND code ~ '[0-9]'));
INSERT INTO order_public_codes SELECT DISTINCT reference FROM orders WHERE reference ~ '^[A-Z0-9]{8}$' AND reference ~ '[A-Z]' AND reference ~ '[0-9]';
CREATE OR REPLACE FUNCTION orders_numero() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate text;
BEGIN
  NEW.order_number := NULL;
  FOR attempt IN 1..128 LOOP
    candidate := upper(left(replace(gen_random_uuid()::text, '-', ''), 8));
    IF candidate !~ '[A-Z]' OR candidate !~ '[0-9]' THEN CONTINUE; END IF;
    INSERT INTO order_public_codes VALUES (candidate) ON CONFLICT DO NOTHING;
    IF FOUND THEN NEW.reference := candidate; RETURN NEW; END IF;
  END LOOP;
  RAISE EXCEPTION 'Impossible de réserver un numéro de commande';
END $$;
CREATE UNIQUE INDEX orders_new_reference_unique ON orders(reference) WHERE order_number IS NULL AND reference ~ '^[A-Z0-9]{8}$';
CREATE FUNCTION orders_reference_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference IS DISTINCT FROM OLD.reference OR NEW.order_number IS DISTINCT FROM OLD.order_number THEN
    RAISE EXCEPTION 'La référence de commande est immuable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER orders_reference_immutable BEFORE UPDATE OF reference, order_number ON orders FOR EACH ROW EXECUTE FUNCTION orders_reference_immutable();
