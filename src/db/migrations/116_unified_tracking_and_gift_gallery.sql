-- Les références déjà émises ne changent pas. Les nouvelles commandes issues d’un QR
-- reçoivent un code cryptographiquement aléatoire, utilisable aussi pour le suivi privé.
ALTER TABLE order_public_codes DROP CONSTRAINT order_public_codes_code_check;
ALTER TABLE order_public_codes ADD CONSTRAINT order_public_codes_code_check CHECK (
 (code ~ '^[A-Z0-9]{8}$' AND code ~ '[A-Z]' AND code ~ '[0-9]') OR code ~ '^[A-F0-9]{20}$');
CREATE OR REPLACE FUNCTION orders_numero() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate text;
BEGIN
 NEW.order_number := NULL;
 FOR attempt IN 1..128 LOOP
  IF NEW.qr_code_id IS NOT NULL THEN
   candidate := upper(encode(gen_random_bytes(10),'hex'));
  ELSE
   candidate := upper(left(replace(gen_random_uuid()::text,'-',''),8));
   IF candidate !~ '[A-Z]' OR candidate !~ '[0-9]' THEN CONTINUE; END IF;
  END IF;
  INSERT INTO order_public_codes VALUES(candidate) ON CONFLICT DO NOTHING;
  IF FOUND THEN NEW.reference:=candidate; RETURN NEW; END IF;
 END LOOP;
 RAISE EXCEPTION 'Impossible de réserver un numéro de commande';
END $$;
ALTER TABLE gift_campaigns ADD COLUMN gallery_entry_id uuid REFERENCES qr_gallery_entries(id) ON DELETE SET NULL;
