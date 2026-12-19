CREATE FUNCTION gift_units_sum(a integer[]) RETURNS bigint LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT sum(i) FROM unnest(a) u(i) $$;
ALTER TABLE gift_campaigns ADD COLUMN prize_stock integer, ADD COLUMN prize_units integer[],
 ADD CHECK ((prize_stock IS NULL AND prize_units IS NULL) OR (prize_stock IS NOT NULL AND prize_stock BETWEEN 1 AND 1000 AND prize_units IS NOT NULL AND cardinality(prize_units)=quantity AND array_position(prize_units,NULL) IS NULL AND 1<=ALL(prize_units) AND gift_units_sum(prize_units)=prize_stock));
ALTER TABLE gift_draws ADD COLUMN prize_units integer CHECK (prize_units IS NULL OR (prize_units BETWEEN 1 AND 1000 AND code IS NOT NULL));
CREATE OR REPLACE FUNCTION gift_allocate(p_venue uuid,p_kind text,p_order uuid,p_stay uuid,p_table uuid,p_qr_kind text,p_directory boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c gift_campaigns%ROWTYPE; winner boolean; serial int; instant timestamptz:=clock_timestamp();
BEGIN
 -- Cette ligne sérialise le rang et le stock. Un paiement ne joue jamais deux fois.
 PERFORM 1 FROM venue_gift_controls g JOIN venues v ON v.id=g.venue_id WHERE g.venue_id=p_venue AND g.mode='enabled' AND v.status='active' AND v.deleted_at IS NULL FOR SHARE OF g;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO c FROM gift_campaigns WHERE venue_id=p_venue AND kind=p_kind AND active FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF c.empty_cards IS NULL THEN
  IF c.awarded>=c.quantity THEN RETURN; END IF;
 ELSIF c.paid_rank>=c.quantity+c.empty_cards THEN RETURN;
 END IF;
 IF (c.period_start IS NOT NULL OR c.period_end IS NOT NULL) AND gift_campaign_phase(c.period_start,c.period_end,(SELECT timezone FROM venues WHERE id=p_venue),instant)<>'running' THEN RETURN; END IF;
 IF c.target='public' AND p_qr_kind IS DISTINCT FROM 'venue' THEN RETURN; END IF;
 IF c.target='tables' AND NOT COALESCE(p_table=ANY(c.table_ids),false) THEN RETURN; END IF;
 IF c.target='directory' AND NOT p_directory THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM gift_draws WHERE order_id=p_order OR stay_id=p_stay) THEN RETURN; END IF;
 serial:=c.paid_rank+1;
 winner:=CASE
  WHEN c.strategy='rank' THEN serial=ANY(c.ranks)
  WHEN c.empty_cards IS NULL THEN random()*100<c.chance
  ELSE random()*(c.quantity+c.empty_cards-c.paid_rank)<c.quantity-c.awarded
 END;
 UPDATE gift_campaigns SET paid_rank=serial,awarded=awarded+CASE WHEN winner THEN 1 ELSE 0 END WHERE id=c.id;
 FOR attempt IN 1..128 LOOP
 INSERT INTO gift_draws(campaign_id,venue_id,paid_rank,order_id,stay_id,code,prize_units)
 VALUES(c.id,p_venue,serial,p_order,p_stay,CASE WHEN winner THEN klean_short_code() END,CASE WHEN winner THEN c.prize_units[CASE WHEN c.strategy='rank' THEN array_position(c.ranks,serial) ELSE c.awarded+1 END] END) ON CONFLICT (code) DO NOTHING;
 IF FOUND THEN RETURN; END IF;
 END LOOP;
 RAISE EXCEPTION 'Impossible de réserver un code cadeau';
END $$;
