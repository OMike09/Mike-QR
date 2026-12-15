-- Module fermé par défaut : aucun changement de facturation et aucun tirage rétroactif.
CREATE TABLE venue_gift_controls (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 mode text NOT NULL DEFAULT 'disabled' CHECK(mode IN ('enabled','hidden','blocked','disabled'))
);
CREATE TABLE gift_campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id),
 kind text NOT NULL CHECK(kind IN ('order','hotel')), title text NOT NULL CHECK(length(title) BETWEEN 2 AND 120),
 target text NOT NULL CHECK(target IN ('all','tables','public','directory')),
 table_ids uuid[] NOT NULL DEFAULT '{}', strategy text NOT NULL CHECK(strategy IN ('rank','random')),
 ranks int[] NOT NULL DEFAULT '{}', chance int NOT NULL CHECK(chance BETWEEN 1 AND 100),
 quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 1000), awarded int NOT NULL DEFAULT 0,
 paid_rank int NOT NULL DEFAULT 0, fixed_day date, active boolean NOT NULL DEFAULT true,
 created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(awarded BETWEEN 0 AND quantity), CHECK(kind='hotel' OR fixed_day IS NULL),
 CHECK((kind='order' AND target IN ('all','tables','public')) OR (kind='hotel' AND target IN ('all','directory')))
);
CREATE UNIQUE INDEX gift_one_active_campaign ON gift_campaigns(venue_id,kind) WHERE active;
CREATE TABLE gift_draws (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES gift_campaigns(id),
 venue_id uuid NOT NULL REFERENCES venues(id), paid_rank int NOT NULL, order_id uuid UNIQUE REFERENCES orders(id),
 stay_id uuid UNIQUE REFERENCES hotel_room_schedule(id), code text UNIQUE,
 revealed_at timestamptz, redeemed_at timestamptz, redeemed_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), scheduled_day date,
 CHECK((order_id IS NULL)<>(stay_id IS NULL)), CHECK(redeemed_at IS NULL OR (code IS NOT NULL AND revealed_at IS NOT NULL)),
 UNIQUE(campaign_id,paid_rank)
);
CREATE INDEX gift_draws_venue_latest ON gift_draws(venue_id,created_at DESC);
ALTER TABLE hotel_room_schedule ADD COLUMN gift_directory_origin boolean NOT NULL DEFAULT false;

-- La condition "payé" s'appuie exclusivement sur des écritures serveur existantes.
CREATE FUNCTION gift_order_paid(p_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM orders o WHERE o.id=p_order AND o.total_xof>0
 AND o.status NOT IN ('cancelled','refused') AND o.payment_status<>'refunded' AND
 (EXISTS(SELECT 1 FROM cash_receipts r WHERE r.order_id=o.id AND r.venue_id=o.venue_id AND r.amount_xof>=o.total_xof)
 OR (o.payment_status='paid' AND (SELECT COALESCE(sum(p.amount_xof),0) FROM payments p WHERE p.order_id=o.id AND p.status='confirmed')>=o.total_xof)))
$$;
CREATE FUNCTION gift_hotel_paid(p_stay uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.id=p_stay AND s.kind<>'block' AND s.state IN ('confirmed','completed')
 AND s.amount_xof>0 AND s.status_token_hash IS NOT NULL
 AND ((SELECT COALESCE(sum(p.amount_xof),0) FROM hotel_payments p WHERE p.reservation_id=s.id)
 + (SELECT COALESCE(sum(r.amount_xof),0) FROM hotel_receipts r WHERE r.reservation_id=s.id))>=s.amount_xof)
$$;
CREATE FUNCTION gift_allocate(p_venue uuid,p_kind text,p_order uuid,p_stay uuid,p_table uuid,p_qr_kind text,p_directory boolean) RETURNS void LANGUAGE plpgsql AS $$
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
 INSERT INTO gift_draws(campaign_id,venue_id,paid_rank,order_id,stay_id,code)
 VALUES(c.id,p_venue,serial,p_order,p_stay,CASE WHEN winner THEN 'KDO-'||upper(replace(gen_random_uuid()::text,'-','')) END);
END $$;
CREATE FUNCTION gift_order_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders%ROWTYPE; source_kind text;
BEGIN
 IF TG_TABLE_NAME='orders' THEN
  IF NEW.payment_status IS DISTINCT FROM 'paid' OR OLD.payment_status IS NOT DISTINCT FROM 'paid' THEN RETURN NEW; END IF;
  o:=NEW;
 ELSE SELECT * INTO o FROM orders WHERE id=NEW.order_id;
 END IF;
 IF o.qr_code_id IS NULL OR NOT gift_order_paid(o.id) THEN RETURN NEW; END IF;
 SELECT kind INTO source_kind FROM qr_codes WHERE id=o.qr_code_id AND venue_id=o.venue_id;
 IF source_kind NOT IN ('venue','table') OR source_kind IS NULL THEN RETURN NEW; END IF;
 PERFORM gift_allocate(o.venue_id,'order',o.id,NULL,o.service_point_id,source_kind,false);
 RETURN NEW;
END $$;
CREATE TRIGGER gift_order_payment AFTER UPDATE OF payment_status ON orders FOR EACH ROW EXECUTE FUNCTION gift_order_event();
CREATE TRIGGER gift_cash_payment AFTER INSERT ON cash_receipts FOR EACH ROW EXECUTE FUNCTION gift_order_event();
CREATE FUNCTION gift_hotel_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s hotel_room_schedule%ROWTYPE;
BEGIN
 SELECT * INTO s FROM hotel_room_schedule WHERE id=NEW.reservation_id FOR UPDATE;
 IF NOT gift_hotel_paid(s.id) THEN RETURN NEW; END IF;
 PERFORM gift_allocate(s.venue_id,'hotel',NULL,s.id,NULL,NULL,s.gift_directory_origin);
 RETURN NEW;
END $$;
CREATE TRIGGER gift_hotel_payment AFTER INSERT ON hotel_payments FOR EACH ROW EXECUTE FUNCTION gift_hotel_event();
CREATE TRIGGER gift_hotel_receipt AFTER INSERT ON hotel_receipts FOR EACH ROW EXECUTE FUNCTION gift_hotel_event();
