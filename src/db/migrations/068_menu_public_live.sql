-- NOTIFY est délivré après la validation de la transaction.
CREATE FUNCTION md_live_og_assignation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE u uuid; e uuid;
BEGIN
 IF TG_OP='DELETE' THEN u:=OLD.user_id; e:=OLD.event_id; ELSE u:=NEW.user_id; e:=NEW.event_id; END IF;
 PERFORM pg_notify('md_menu_public','ogagent:'||u::text);
 PERFORM pg_notify('md_menu_public','ogevent:'||e::text);
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_og_assignation AFTER INSERT OR UPDATE OR DELETE ON og_agents FOR EACH ROW EXECUTE FUNCTION md_live_og_assignation();
CREATE FUNCTION md_live_og_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('md_menu_public','ogevent:'||NEW.event_id::text);
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_og_operation AFTER INSERT ON og_history FOR EACH ROW EXECUTE FUNCTION md_live_og_operation();
CREATE TRIGGER md_live_og_participant AFTER INSERT ON og_participants FOR EACH ROW EXECUTE FUNCTION md_live_og_operation();

CREATE FUNCTION md_detecter_menu() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a jsonb; n jsonb; v uuid; champs text[];
BEGIN
 IF TG_OP<>'INSERT' THEN a:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN n:=to_jsonb(NEW); END IF;
 v:=coalesce(n->>'venue_id',a->>'venue_id')::uuid;
 champs:=ARRAY['name','description','position','image_url','service_mode','deleted_at'];
 IF TG_TABLE_NAME='products' THEN
  champs:=champs||ARRAY['price_xof','is_available','category_id','image_fit','image_focus_x','image_focus_y','track_stock','stock_visible'];
 ELSE champs:=champs||ARRAY['is_active']; END IF;
 IF TG_OP<>'UPDATE' OR EXISTS(SELECT 1 FROM unnest(champs) c WHERE a->c IS DISTINCT FROM n->c)
 OR (TG_TABLE_NAME='products' AND (n->>'track_stock')::boolean AND (n->>'is_available')::boolean AND n->>'deleted_at' IS NULL
   AND (n->>'category_id' IS NULL OR EXISTS(SELECT 1 FROM categories WHERE id=(n->>'category_id')::uuid AND is_active AND deleted_at IS NULL))
   AND (((a->>'stock_quantity')::int<=0) IS DISTINCT FROM ((n->>'stock_quantity')::int<=0)
     OR (n->>'stock_visible' IS DISTINCT FROM 'false'
       AND EXISTS(SELECT 1 FROM venues WHERE id=v AND stock_display='exact' AND settings->'stockVisible' IS DISTINCT FROM 'false'::jsonb)
       AND NOT EXISTS(SELECT 1 FROM platform_settings WHERE key='features.stock_visible' AND value #>> '{}'='false')
       AND EXISTS(SELECT 1 FROM unnest(ARRAY['stock_quantity','stock_low_threshold','stock_warning_threshold','stock_low_message','stock_warning_message','stock_out_message']) c WHERE a->c IS DISTINCT FROM n->c)))) THEN
   PERFORM pg_notify('md_menu_public','menu:'||v::text);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_menu_produits AFTER INSERT OR UPDATE OR DELETE ON products FOR EACH ROW EXECUTE FUNCTION md_detecter_menu();
CREATE TRIGGER md_live_menu_categories AFTER INSERT OR UPDATE OR DELETE ON categories FOR EACH ROW EXECUTE FUNCTION md_detecter_menu();
CREATE FUNCTION md_detecter_reglages_publics() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
 IF TG_TABLE_NAME='venues' THEN
  IF ROW(OLD.name,OLD.logo_url,OLD.cover_url,OLD.theme,OLD.ordering_enabled,OLD.status,OLD.deleted_at,OLD.stock_display,OLD.settings->'stockVisible')
     IS DISTINCT FROM ROW(NEW.name,NEW.logo_url,NEW.cover_url,NEW.theme,NEW.ordering_enabled,NEW.status,NEW.deleted_at,NEW.stock_display,NEW.settings->'stockVisible') THEN
    PERFORM pg_notify('md_menu_public','menu:'||NEW.id::text);
  END IF;
 ELSE
  IF TG_OP='DELETE' THEN k:=OLD.key; ELSE k:=NEW.key; END IF;
  IF k IN ('features.stock_visible','stock.low_threshold_default','stock.warning_threshold_default','stock.allow_custom_messages','stock.quantity_color','stock.quantity_size','stock.quantity_style','brand.accent_color','brand.background_color','brand.price_color','brand.surface_color','brand.text_color','brand.heading_color','brand.notification_color','brand.charte_version','brand.client_text_size')
     AND (TG_OP<>'UPDATE' OR OLD.value IS DISTINCT FROM NEW.value) THEN
    PERFORM pg_notify('md_menu_public','menu:*');
  END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_menu_etablissement AFTER UPDATE ON venues FOR EACH ROW EXECUTE FUNCTION md_detecter_reglages_publics();
CREATE TRIGGER md_live_menu_plateforme AFTER INSERT OR UPDATE OR DELETE ON platform_settings FOR EACH ROW EXECUTE FUNCTION md_detecter_reglages_publics();

CREATE FUNCTION md_detecter_suivi() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ident uuid;
BEGIN
 IF TG_TABLE_NAME='orders' THEN ident:=NEW.id;
 ELSIF TG_OP='DELETE' THEN ident:=OLD.order_id;
 ELSE ident:=NEW.order_id; END IF;
 PERFORM pg_notify('md_menu_public','suivi:'||ident::text);
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_suivi_commandes AFTER UPDATE OF status,payment_status,total_xof,client_payment_method ON orders FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();
CREATE TRIGGER md_live_suivi_historique AFTER INSERT ON order_status_history FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();
CREATE TRIGGER md_live_suivi_articles AFTER INSERT OR UPDATE OR DELETE ON order_items FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();
CREATE TRIGGER md_live_suivi_annulations AFTER INSERT OR UPDATE ON order_cancel_requests FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();
CREATE TRIGGER md_live_suivi_paiements AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();
CREATE TRIGGER md_live_suivi_jeton AFTER UPDATE OF revoked_at,token_hash OR DELETE ON order_tracking_tokens FOR EACH ROW EXECUTE FUNCTION md_detecter_suivi();

CREATE FUNCTION md_live_interne() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x jsonb; v text;
BEGIN
 IF TG_OP='DELETE' THEN x:=to_jsonb(OLD); ELSE x:=to_jsonb(NEW); END IF;
 v:=x->>'venue_id';
 PERFORM pg_notify('md_menu_public',TG_ARGV[0]||':'||v);
 IF TG_TABLE_NAME='products' OR TG_TABLE_NAME='categories' THEN PERFORM pg_notify('md_menu_public','achats:'||v); END IF;
 IF TG_TABLE_NAME='purchase_receipts' THEN PERFORM pg_notify('md_menu_public','depenses:'||v); END IF;
 IF TG_TABLE_NAME='venue_credit_payments' THEN PERFORM pg_notify('md_menu_public','caisse:'||v); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_interne_produits AFTER INSERT OR UPDATE OR DELETE ON products FOR EACH ROW EXECUTE FUNCTION md_live_interne('interne');
CREATE TRIGGER md_live_interne_categories AFTER INSERT OR UPDATE OR DELETE ON categories FOR EACH ROW EXECUTE FUNCTION md_live_interne('interne');
CREATE TRIGGER md_live_interne_reserve AFTER INSERT OR UPDATE OR DELETE ON reserve_stock FOR EACH ROW EXECUTE FUNCTION md_live_interne('achats');
CREATE TRIGGER md_live_interne_bons AFTER INSERT OR UPDATE OR DELETE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION md_live_interne('achats');
CREATE TRIGGER md_live_interne_fournisseurs AFTER INSERT OR UPDATE OR DELETE ON venue_suppliers FOR EACH ROW EXECUTE FUNCTION md_live_interne('achats');
CREATE TRIGGER md_live_interne_receptions AFTER INSERT ON purchase_receipts FOR EACH ROW EXECUTE FUNCTION md_live_interne('achats');
CREATE TRIGGER md_live_interne_depenses AFTER INSERT OR UPDATE OR DELETE ON venue_expenses FOR EACH ROW EXECUTE FUNCTION md_live_interne('depenses');
CREATE TRIGGER md_live_interne_types AFTER INSERT OR UPDATE OR DELETE ON consignment_types FOR EACH ROW EXECUTE FUNCTION md_live_interne('consignations');
CREATE TRIGGER md_live_interne_consigne AFTER INSERT OR UPDATE OR DELETE ON consignment_transactions FOR EACH ROW EXECUTE FUNCTION md_live_interne('consignations');
CREATE TRIGGER md_live_interne_credits AFTER INSERT OR UPDATE OR DELETE ON venue_credits FOR EACH ROW EXECUTE FUNCTION md_live_interne('credits');
CREATE TRIGGER md_live_interne_credit_paiement AFTER INSERT OR UPDATE OR DELETE ON venue_credit_payments FOR EACH ROW EXECUTE FUNCTION md_live_interne('credits');
CREATE TRIGGER md_live_interne_caisse AFTER INSERT OR UPDATE OR DELETE ON cash_receipts FOR EACH ROW EXECUTE FUNCTION md_live_interne('caisse');
CREATE TRIGGER md_live_interne_caisse_regles AFTER INSERT OR UPDATE OR DELETE ON venue_cash_visibility FOR EACH ROW EXECUTE FUNCTION md_live_interne('droits-caisse');
CREATE TRIGGER md_live_interne_caisse_grants AFTER INSERT OR UPDATE OR DELETE ON venue_cash_grants FOR EACH ROW EXECUTE FUNCTION md_live_interne('droits-caisse');
CREATE FUNCTION md_live_droits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x jsonb;
BEGIN
 IF TG_OP='DELETE' THEN x:=to_jsonb(OLD); ELSE x:=to_jsonb(NEW); END IF;
 PERFORM pg_notify('md_menu_public','droits:'||CASE WHEN TG_TABLE_NAME='users' THEN x->>'id' ELSE x->>'user_id' END);
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_droits_individuels AFTER INSERT OR UPDATE OR DELETE ON user_permissions FOR EACH ROW EXECUTE FUNCTION md_live_droits();
CREATE TRIGGER md_live_droits_roles AFTER INSERT OR UPDATE OR DELETE ON user_roles FOR EACH ROW EXECUTE FUNCTION md_live_droits();
CREATE TRIGGER md_live_droits_equipe AFTER INSERT OR UPDATE OR DELETE ON venue_members FOR EACH ROW EXECUTE FUNCTION md_live_droits();
CREATE TRIGGER md_live_droits_credit AFTER INSERT OR UPDATE OR DELETE ON venue_credit_permissions FOR EACH ROW EXECUTE FUNCTION md_live_droits();
CREATE TRIGGER md_live_droits_compte AFTER UPDATE OF status,deleted_at,must_change_password ON users FOR EACH ROW WHEN(ROW(OLD.status,OLD.deleted_at,OLD.must_change_password) IS DISTINCT FROM ROW(NEW.status,NEW.deleted_at,NEW.must_change_password)) EXECUTE FUNCTION md_live_droits();
CREATE FUNCTION md_live_galerie() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('md_menu_public','galerie:pdg');
 IF (TG_OP<>'INSERT' AND OLD.state='published') OR (TG_OP<>'DELETE' AND NEW.state='published') THEN
   PERFORM pg_notify('md_menu_public','galerie:publiee');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_galerie_entries AFTER INSERT OR UPDATE OR DELETE ON qr_gallery_entries FOR EACH ROW EXECUTE FUNCTION md_live_galerie();

CREATE FUNCTION md_live_fournisseur() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x jsonb; a jsonb; n jsonb; v uuid;
BEGIN
 IF TG_OP<>'INSERT' THEN a:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN n:=to_jsonb(NEW); END IF;
 x:=coalesce(n,a);
 CASE TG_TABLE_NAME
 WHEN 'supplier_account_links','supplier_profiles' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||(x->>'user_id'));
 WHEN 'venue_suppliers' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||user_id::text) FROM supplier_account_links WHERE supplier_id=(x->>'id')::uuid;
 WHEN 'supplier_offers' THEN
  v:=(x->>'venue_id')::uuid;
  PERFORM pg_notify('md_menu_public','achats:'||v::text);
  IF a->>'status'='published' OR n->>'status'='published' THEN
   PERFORM pg_notify('md_menu_public','fournisseur:'||l.user_id::text)
    FROM supplier_account_links l JOIN venue_suppliers s ON s.id=l.supplier_id WHERE s.venue_id=v AND s.status='active';
  END IF;
 WHEN 'supplier_offer_replies' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||(x->>'user_id'));
  PERFORM pg_notify('md_menu_public','achats:'||venue_id::text) FROM supplier_offers WHERE id=(x->>'offer_id')::uuid;
 WHEN 'purchase_receipts' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||l.user_id::text)
   FROM purchase_orders o JOIN supplier_account_links l ON l.supplier_id=o.supplier_id
   JOIN venue_suppliers s ON s.id=l.supplier_id AND s.status='active' AND s.venue_id=o.venue_id
   WHERE o.id=(x->>'purchase_order_id')::uuid AND o.venue_id=(x->>'venue_id')::uuid;
 WHEN 'purchase_orders' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||l.user_id::text)
   FROM supplier_offers o JOIN supplier_account_links l ON l.supplier_id=(x->>'supplier_id')::uuid
   JOIN venue_suppliers s ON s.id=l.supplier_id AND s.status='active' AND s.venue_id=o.venue_id
   WHERE o.purchase_order_id=(x->>'id')::uuid AND o.venue_id=(x->>'venue_id')::uuid;
 WHEN 'reserve_stock' THEN
  PERFORM pg_notify('md_menu_public','fournisseur:'||l.user_id::text)
   FROM supplier_account_links l JOIN venue_suppliers s ON s.id=l.supplier_id
   WHERE l.share_reserve AND s.status='active' AND s.venue_id=(x->>'venue_id')::uuid AND EXISTS(
    SELECT 1 FROM purchase_orders o JOIN purchase_receipts r ON r.purchase_order_id=o.id AND r.venue_id=o.venue_id
    JOIN purchase_receipt_items i ON i.receipt_id=r.id WHERE o.supplier_id=s.id AND o.venue_id=s.venue_id AND i.product_id=(x->>'product_id')::uuid);
 ELSE NULL;
 END CASE;
 RETURN NULL;
END $$;
CREATE TRIGGER md_live_supplier_links AFTER INSERT OR UPDATE OR DELETE ON supplier_account_links FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_profile AFTER INSERT OR UPDATE OR DELETE ON supplier_profiles FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_archive AFTER UPDATE OF status ON venue_suppliers FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_offres AFTER INSERT OR UPDATE OR DELETE ON supplier_offers FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_reponses AFTER INSERT OR UPDATE OR DELETE ON supplier_offer_replies FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_receptions AFTER INSERT ON purchase_receipts FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_reserve AFTER INSERT OR UPDATE OR DELETE ON reserve_stock FOR EACH ROW EXECUTE FUNCTION md_live_fournisseur();
CREATE TRIGGER md_live_supplier_bons AFTER UPDATE OF status ON purchase_orders FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION md_live_fournisseur();
