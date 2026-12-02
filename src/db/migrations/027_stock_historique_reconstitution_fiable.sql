-- ============================================================================================
-- 027 — STOCK : reconstitution prudente des stocks avant/après sur l'historique existant.
--
-- 026 a ajouté les colonnes d'audit, mais l'ancien cumul partant de zéro pouvait présenter une
-- quantité d'ouverture inventée pour un produit déjà en stock. Ici, l'ouverture est reconstruite
-- depuis le stock courant, moins les mouvements connus. On ne remplit l'historique que si cette
-- séquence reste dans les limites d'un stock valide. Les deltas, dates, auteurs et motifs ne sont
-- jamais modifiés; en cas de doute, les deux nouvelles colonnes restent NULL.
-- ============================================================================================

-- Ces lignes précèdent le démarrage du nouveau code pendant le déploiement. On recalcule leur
-- avant/après depuis la référence actuelle; les mouvements créés après le démarrage sont écrits
-- directement avec leurs snapshots par src/modules/catalog/stock.js.
UPDATE stock_movements
   SET quantite_avant = NULL, quantite_apres = NULL
 WHERE quantite_avant IS NOT NULL OR quantite_apres IS NOT NULL;

WITH totaux AS (
  SELECT product_id, SUM(delta) AS total_delta
    FROM stock_movements
   GROUP BY product_id
), ouverture AS (
  SELECT p.id AS product_id,
         p.stock_quantity::bigint - COALESCE(t.total_delta, 0) AS quantite_initiale
    FROM products p
    LEFT JOIN totaux t ON t.product_id = p.id
), cumul AS (
  SELECT m.id, m.product_id, m.delta, o.quantite_initiale,
         o.quantite_initiale + SUM(m.delta) OVER (
           PARTITION BY m.product_id ORDER BY m.created_at, m.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS apres
    FROM stock_movements m
    JOIN ouverture o ON o.product_id = m.product_id
), verifie AS (
  SELECT id, delta, quantite_initiale, apres,
         MIN(apres) OVER (PARTITION BY product_id) AS minimum_apres
    FROM cumul
)
UPDATE stock_movements m
   SET quantite_apres = v.apres::integer,
       quantite_avant = (v.apres - v.delta)::integer
  FROM verifie v
 WHERE v.id = m.id
   AND v.quantite_initiale BETWEEN 0 AND 2147483647
   AND v.minimum_apres BETWEEN 0 AND 2147483647
   AND v.apres BETWEEN 0 AND 2147483647
   AND (v.apres - v.delta) BETWEEN 0 AND 2147483647;

COMMENT ON COLUMN stock_movements.quantite_avant IS
  'Stock immédiatement avant le mouvement; NULL quand la reconstitution des anciennes données n''est pas sûre.';
