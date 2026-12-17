-- Composant à intégrer ; ne pas exécuter seul en production.
CREATE TABLE kit76_boissons (
  id uuid PRIMARY KEY,
  venue_id uuid NOT NULL,
  nom text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 80),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  activer boolean NOT NULL DEFAULT true,
  UNIQUE (venue_id,id)
);
CREATE UNIQUE INDEX kit76_boissons_nom ON kit76_boissons (venue_id,lower(btrim(nom)));
CREATE TABLE kit76_reservations (
  order_id uuid NOT NULL REFERENCES orders(id),
  venue_id uuid NOT NULL,
  boisson_id uuid NOT NULL,
  bouteilles integer NOT NULL CHECK (bouteilles > 0),
  restitue_at timestamptz,
  PRIMARY KEY(order_id,boisson_id),
  FOREIGN KEY (venue_id,boisson_id) REFERENCES kit76_boissons(venue_id,id)
);
-- p_bouteilles : objet JSON {id_boisson: nombre}, calculé et validé côté serveur
-- pour l'ensemble de la commande. Appeler dans la transaction de création.
CREATE FUNCTION kit76_reserver(p_venue uuid,p_order uuid,p_bouteilles jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r record; v_statut text;
BEGIN
  SELECT status::text INTO v_statut FROM orders WHERE id=p_order AND venue_id=p_venue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable'; END IF;
  IF v_statut IN ('cancelled','refused','served') THEN RAISE EXCEPTION 'Commande non réservable'; END IF;
  IF jsonb_typeof(p_bouteilles) IS DISTINCT FROM 'object' OR p_bouteilles='{}'::jsonb THEN RAISE EXCEPTION 'Composition vide'; END IF;
  IF EXISTS(SELECT 1 FROM kit76_reservations WHERE order_id=p_order) THEN
    IF (SELECT jsonb_object_agg(boisson_id::text,bouteilles) FROM kit76_reservations WHERE order_id=p_order AND restitue_at IS NULL) IS DISTINCT FROM p_bouteilles THEN RAISE EXCEPTION 'Réservation différente de la demande initiale'; END IF;
    RETURN false;
  END IF;
  FOR r IN SELECT key::uuid AS id, value AS q FROM jsonb_each(p_bouteilles) ORDER BY 1 LOOP
    IF jsonb_typeof(r.q)<>'number' OR r.q::text !~ '^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'Quantité invalide'; END IF;
    UPDATE kit76_boissons SET stock=stock-(r.q::text)::int WHERE venue_id=p_venue AND id=r.id AND activer AND stock >= (r.q::text)::int;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stock insuffisant ou boisson indisponible'; END IF;
    INSERT INTO kit76_reservations(order_id,venue_id,boisson_id,bouteilles) VALUES(p_order,p_venue,r.id,(r.q::text)::int);
  END LOOP;
  RETURN true;
END $$;
-- Appeler après le changement d'état, dans la même transaction que l'annulation.
CREATE FUNCTION kit76_restituer(p_venue uuid,p_order uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r record; v_statut text; n integer:=0;
BEGIN
  SELECT status::text INTO v_statut FROM orders WHERE id=p_order AND venue_id=p_venue FOR UPDATE;
  IF NOT FOUND OR v_statut NOT IN ('cancelled','refused') THEN RAISE EXCEPTION 'Commande non annulée'; END IF;
  FOR r IN SELECT boisson_id,bouteilles FROM kit76_reservations WHERE order_id=p_order AND venue_id=p_venue AND restitue_at IS NULL ORDER BY boisson_id LOOP
    UPDATE kit76_boissons SET stock=stock+r.bouteilles WHERE venue_id=p_venue AND id=r.boisson_id;
    UPDATE kit76_reservations SET restitue_at=now() WHERE order_id=p_order AND boisson_id=r.boisson_id;
    n:=n+r.bouteilles;
  END LOOP;
  RETURN n;
END $$;

-- Liaison explicite : aucun kit déjà publié ne change de comportement à la migration.
CREATE TABLE kit76_formules (
  venue_id uuid NOT NULL,
  produit_id uuid PRIMARY KEY REFERENCES products(id),
  type text NOT NULL CHECK(type IN ('uniforme','mixte')),
  taille integer NOT NULL CHECK(taille BETWEEN 1 AND 24),
  boisson_imposee uuid,
  CHECK(type='uniforme' OR (taille>=2 AND boisson_imposee IS NULL)),
  FOREIGN KEY(venue_id,boisson_imposee) REFERENCES kit76_boissons(venue_id,id)
);
