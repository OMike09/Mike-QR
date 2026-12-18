CREATE TABLE gift_gallery_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 2097152),
  mime text NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  checksum text NOT NULL,
  published boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX gift_gallery_published_name ON gift_gallery_items(lower(btrim(name))) WHERE published;
CREATE UNIQUE INDEX gift_gallery_published_checksum ON gift_gallery_items(checksum) WHERE published;
ALTER TABLE gift_campaigns ADD COLUMN period_start date, ADD COLUMN period_end date,
 ADD COLUMN gift_gallery_id uuid REFERENCES gift_gallery_items(id),
 ADD CHECK ((period_start IS NULL AND period_end IS NULL) OR (period_start IS NOT NULL AND period_end IS NOT NULL AND period_end>=period_start)),
 ADD CHECK (gift_gallery_id IS NULL OR gallery_entry_id IS NULL);
-- Les anciens gains gardent leur image enregistrée dans gift_draws.
UPDATE gift_campaigns SET gallery_entry_id=NULL WHERE gallery_entry_id IS NOT NULL;
ALTER TABLE gift_draws ADD COLUMN gift_gallery_id uuid REFERENCES gift_gallery_items(id);
CREATE INDEX gift_draws_new_gallery ON gift_draws(gift_gallery_id) WHERE gift_gallery_id IS NOT NULL;

-- Utilisé par la gestion et par le déclencheur de paiement ; bornes en jours locaux.
CREATE FUNCTION gift_campaign_phase(p_start date,p_end date,p_timezone text,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN d<p_start THEN 'scheduled' WHEN d>p_end THEN 'ended' ELSE 'running' END
 FROM (SELECT (p_at AT TIME ZONE COALESCE((SELECT name FROM pg_timezone_names WHERE name=p_timezone LIMIT 1),'Africa/Abidjan'))::date AS d) q
$$;

CREATE OR REPLACE FUNCTION snapshot_gift_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.code IS NOT NULL THEN
  SELECT gallery_entry_id,gift_gallery_id INTO NEW.gallery_entry_id,NEW.gift_gallery_id FROM gift_campaigns WHERE id=NEW.campaign_id;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION gift_allocate(p_venue uuid,p_kind text,p_order uuid,p_stay uuid,p_table uuid,p_qr_kind text,p_directory boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c gift_campaigns%ROWTYPE; winner boolean; serial int; instant timestamptz:=clock_timestamp();
BEGIN
 -- Cette ligne sérialise le rang et le stock. Un paiement ne joue jamais deux fois.
 PERFORM 1 FROM venue_gift_controls g JOIN venues v ON v.id=g.venue_id WHERE g.venue_id=p_venue AND g.mode='enabled' AND v.status='active' AND v.deleted_at IS NULL FOR SHARE OF g;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO c FROM gift_campaigns WHERE venue_id=p_venue AND kind=p_kind AND active FOR UPDATE;
 IF NOT FOUND OR c.awarded>=c.quantity THEN RETURN; END IF;
 IF (c.period_start IS NOT NULL OR c.period_end IS NOT NULL) AND gift_campaign_phase(c.period_start,c.period_end,(SELECT timezone FROM venues WHERE id=p_venue),instant)<>'running' THEN RETURN; END IF;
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
