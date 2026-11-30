-- ============================================================================================
-- 016 — PARCOURS DE SERVICE DES COMMANDES (phase 6.5, point 6).
--
-- Le mode de service se décide sur le produit, ou sur sa catégorie. Il est FIGÉ sur la commande au
-- moment où elle est passée : si le marchand change la catégorie « Boissons » le lendemain, la
-- commande d'hier ne change pas de parcours rétroactivement. C'est la seule façon d'avoir un suivi
-- historique qui ne mente pas.
--
-- Défaut '' pour les commandes existantes : « inconnu ». Elles restent affichées comme avant et
-- suivent le parcours complet ; aucun état n'est réécrit.
-- ============================================================================================

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS service_mode code_court NOT NULL DEFAULT '';

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_service_mode_check;
ALTER TABLE orders ADD CONSTRAINT orders_service_mode_check
  CHECK (service_mode IN ('', 'direct', 'prepared'));

COMMENT ON COLUMN orders.service_mode IS
  'Parcours figé à la création : direct = servi immédiatement, prepared = cuisine, '' = commande antérieure à la 6.5.';

CREATE INDEX IF NOT EXISTS orders_service_mode_idx ON orders (venue_id, service_mode)
  WHERE service_mode <> '';

-- Correction de la vue de stock : la 014 exposait une colonne « initial » calculée à partir
-- d'agrégats eux-mêmes dérivés du stock courant — donc fausse dès la première annulation.
-- On ne devine pas une quantité initiale : on montre les mouvements, qui sont la vérité.
DROP VIEW IF EXISTS v_stock_par_produit;
CREATE VIEW v_stock_par_produit AS
SELECT p.venue_id,
       p.id AS product_id,
       p.name,
       p.track_stock,
       p.stock_quantity AS restant,
       COALESCE(SUM(CASE WHEN m.reason = 'order'      THEN -m.delta ELSE 0 END), 0)::int AS vendus,
       COALESCE(SUM(CASE WHEN m.reason = 'restock'    THEN  m.delta ELSE 0 END), 0)::int AS entrees,
       COALESCE(SUM(CASE WHEN m.reason IN ('adjustment','loss') THEN m.delta ELSE 0 END), 0)::int AS ajustements,
       COALESCE(SUM(CASE WHEN m.reason = 'cancel'     THEN  m.delta ELSE 0 END), 0)::int AS annulations
  FROM products p
  LEFT JOIN stock_movements m ON m.product_id = p.id
 WHERE p.deleted_at IS NULL
 GROUP BY p.venue_id, p.id, p.name, p.track_stock, p.stock_quantity;

COMMENT ON VIEW v_stock_par_produit IS
  'Stock par produit : restant, vendus, entrées, ajustements, annulations. Aucune valeur inventée.';
