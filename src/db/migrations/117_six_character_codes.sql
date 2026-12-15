ALTER TABLE order_public_codes DROP CONSTRAINT order_public_codes_code_check;
ALTER TABLE order_public_codes ADD CONSTRAINT order_public_codes_code_check CHECK (
 (code ~ '^[A-Z0-9]{6}$' AND code ~ '[A-Z]' AND code ~ '[0-9]') OR
 (code ~ '^[A-Z0-9]{8}$' AND code ~ '[A-Z]' AND code ~ '[0-9]') OR code ~ '^[A-F0-9]{20}$');
CREATE FUNCTION klean_short_code() RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE s text; b bytea; n int; alphabet constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
BEGIN LOOP
 s:=''; b:=gen_random_bytes(12);
 FOR i IN 0..11 LOOP
 n:=get_byte(b,i);
 IF n<252 THEN s:=s||substr(alphabet,1+n%36,1); END IF;
 EXIT WHEN length(s)=6;
 END LOOP;
 IF length(s)=6 AND s~'[0-9]' AND s~'[A-Z]' THEN RETURN s; END IF;
END LOOP; END $$;
CREATE TABLE short_code_rate (bucket bigint NOT NULL, scope text NOT NULL, attempts int NOT NULL, PRIMARY KEY(bucket,scope));
CREATE OR REPLACE FUNCTION orders_numero() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate text;
BEGIN
 NEW.order_number := NULL;
 FOR attempt IN 1..128 LOOP
  IF NEW.qr_code_id IS NOT NULL THEN
   candidate := klean_short_code();
  ELSE
   candidate := upper(left(replace(gen_random_uuid()::text,'-',''),8));
   IF candidate !~ '[A-Z]' OR candidate !~ '[0-9]' THEN CONTINUE; END IF;
  END IF;
  INSERT INTO order_public_codes VALUES(candidate) ON CONFLICT DO NOTHING;
  IF FOUND THEN NEW.reference:=candidate; RETURN NEW; END IF;
 END LOOP;
 RAISE EXCEPTION 'Impossible de réserver un numéro de commande';
END $$;
CREATE OR REPLACE FUNCTION gift_allocate(p_venue uuid,p_kind text,p_order uuid,p_stay uuid,p_table uuid,p_qr_kind text,p_directory boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c gift_campaigns%ROWTYPE; winner boolean; serial int;
BEGIN
 -- Cette ligne sérialise le rang et le stock. Un paiement ne joue jamais deux fois.
 PERFORM 1 FROM venue_gift_controls g JOIN venues v ON v.id=g.venue_id WHERE g.venue_id=p_venue AND g.mode='enabled' AND v.status='active' AND v.deleted_at IS NULL FOR SHARE OF g;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO c FROM gift_campaigns WHERE venue_id=p_venue AND kind=p_kind AND active FOR UPDATE;
 IF NOT FOUND OR c.awarded>=c.quantity THEN RETURN; END IF;
 IF c.target='public' AND p_qr_kind IS DISTINCT FROM 'venue' THEN RETURN; END IF;
 IF c.target='tables' AND NOT COALESCE(p_table=ANY(c.table_ids),false) THEN RETURN; END IF;
 IF c.target='directory' AND NOT p_directory THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM gift_draws WHERE order_id=p_order OR stay_id=p_stay) THEN RETURN; END IF;
 serial:=c.paid_rank+1;
 winner:=CASE WHEN c.strategy='rank' THEN serial=ANY(c.ranks) ELSE random()*100<c.chance END;
 UPDATE gift_campaigns SET paid_rank=serial,awarded=awarded+CASE WHEN winner THEN 1 ELSE 0 END WHERE id=c.id;
 FOR attempt IN 1..128 LOOP
 INSERT INTO gift_draws(campaign_id,venue_id,paid_rank,order_id,stay_id,code)
 VALUES(c.id,p_venue,serial,p_order,p_stay,CASE WHEN winner THEN klean_short_code() END) ON CONFLICT (code) DO NOTHING;
 IF FOUND THEN RETURN; END IF;
 END LOOP;
 RAISE EXCEPTION 'Impossible de réserver un code cadeau';
END $$;
