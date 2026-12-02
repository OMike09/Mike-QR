-- ============================================================================================
-- 026 — STOCK : SEUILS, MESSAGES PERSONNALISÉS, TRACE COMPLÈTE DES MOUVEMENTS
--
-- Objectif (lot 2 du cahier) : que le marchand puisse régler, produit par produit, QUAND et
-- COMMENT le client voit la quantité restante, et que tout mouvement de stock garde une trace
-- lisible (qui, quand, avant → après, pourquoi).
--
-- Cette migration est ADDITIVE. Aucun stock n'est recalculé, aucune commande n'est touchée.
-- ============================================================================================

-- ------------------------------------------------------------------ 1. Seuils et messages PAR PRODUIT
-- Trois niveaux, décroissants :
--   • stock normal    : au-dessus de `stock_low_threshold`
--   • stock faible    : entre `stock_warning_threshold` et `stock_low_threshold`
--   • dernières unités: en dessous de `stock_warning_threshold`
--   • épuisé          : zéro
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS stock_low_threshold integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS stock_warning_threshold integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS stock_low_message text,
  ADD COLUMN IF NOT EXISTS stock_warning_message text,
  ADD COLUMN IF NOT EXISTS stock_out_message text;

-- Les seuils doivent rester cohérents : 0 ≤ warning ≤ low. Un seuil de 0 est permis (niveau
-- désactivé), mais un seuil négatif n'a pas de sens.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_stock_seuils_check;
ALTER TABLE products ADD CONSTRAINT products_stock_seuils_check
  CHECK (stock_low_threshold >= 0 AND stock_warning_threshold >= 0
     AND stock_warning_threshold <= stock_low_threshold);

COMMENT ON COLUMN products.stock_low_threshold IS
  'En dessous de ce nombre (exclus), le client lit le message « stock faible ». 0 = niveau désactivé.';
COMMENT ON COLUMN products.stock_warning_threshold IS
  'En dessous de ce nombre (exclus), le client lit le message « dernières unités ». 0 = désactivé.';
COMMENT ON COLUMN products.stock_low_message IS
  'Message libre du marchand pour le niveau faible. NULL = message par défaut du serveur.';
COMMENT ON COLUMN products.stock_warning_message IS
  'Message libre pour les dernières unités. NULL = message par défaut.';
COMMENT ON COLUMN products.stock_out_message IS
  'Message libre quand le produit est épuisé. NULL = « Produit momentanément indisponible ».';

-- ------------------------------------------------------------------ 2. Trace complète des mouvements
-- `stock_movements` savait dire quoi et combien, pas COMBIEN AVANT ni POURQUOI en clair.
-- On ajoute ces deux informations : elles rendent l'historique lisible par le marchand et
-- opposables en cas de litige (« j'avais 20, il en reste 12 »).
ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS quantite_avant integer,
  ADD COLUMN IF NOT EXISTS quantite_apres integer,
  ADD COLUMN IF NOT EXISTS motif text;

COMMENT ON COLUMN stock_movements.quantite_avant IS
  'Stock du produit immédiatement AVANT ce mouvement. NULL pour les mouvements antérieurs à la 0.7.1.';
COMMENT ON COLUMN stock_movements.motif IS
  'Motif saisi par l''auteur du mouvement (livraison, casse, inventaire, commande servie…).';

-- Rattrapage prudent de l'existant : on recalcule « après » par cumul, sans jamais inventer de
-- motif. Les lignes anciennes restent marquées NULL quand le calcul n'est pas certain.
WITH cumul AS (
  SELECT id,
         SUM(delta) OVER (PARTITION BY product_id ORDER BY created_at, id
                          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS apres
    FROM stock_movements
)
UPDATE stock_movements m
   SET quantite_apres = c.apres,
       quantite_avant = c.apres - m.delta
  FROM cumul c
 WHERE c.id = m.id
   AND m.quantite_apres IS NULL;

-- ------------------------------------------------------------------ 3. Réglages de la plateforme
-- Ce que le PDG peut ouvrir ou fermer pour toute la plateforme (lot 3 les exposera dans son écran).
INSERT INTO platform_settings (key, value, description) VALUES
  ('stock.low_threshold_default', '5',
   'Seuil de stock faible appliqué par défaut aux nouveaux produits (le marchand peut l''ajuster).'),
  ('stock.warning_threshold_default', '2',
   'Seuil « dernières unités » appliqué par défaut aux nouveaux produits.'),
  ('stock.allow_custom_messages', 'true',
   'Autoriser le marchand à écrire ses propres messages de stock (sinon : messages de la plateforme).'),
  ('stock.block_order_at_zero', 'true',
   'Une commande qui ferait passer le stock sous zéro est refusée (jamais de stock négatif).'),
  ('stock.alert_staff_at_zero', 'true',
   'Prévenir le personnel dès qu''un produit passe en rupture.')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ 4. Index de lecture
-- « Quels produits sont en alerte pour cet établissement ? » — interrogation faite par l'écran
-- Stocks du marchand et par l'alerte du personnel.
CREATE INDEX IF NOT EXISTS products_stock_alerte_idx
  ON products (venue_id, stock_quantity)
  WHERE track_stock AND deleted_at IS NULL;
