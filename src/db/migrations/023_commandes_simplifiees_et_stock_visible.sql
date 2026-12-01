-- ============================================================================================
-- 023 — COMMANDES SIMPLIFIÉES, STOCK VISIBLE, PARAMÈTRES PAR ÉTABLISSEMENT
--
-- Cette migration est ADDITIVE : elle ajoute des colonnes et des réglages, elle n'en supprime
-- aucun. Aucune commande, aucun produit, aucun compte, aucun historique n'est modifié ni effacé.
-- Les commandes en cours gardent leur statut actuel ; c'est l'INTERFACE qui les ramène aux trois
-- étapes demandées (Nouvelle, Acceptée, Servie).
-- ============================================================================================

-- ------------------------------------------------------------------ 1. STOCK PAR PRODUIT
-- Jusqu'ici, « afficher la quantité exacte » était un réglage de l'ÉTABLISSEMENT : un seul
-- interrupteur pour tout le menu. On ajoute le choix PAR PRODUIT, indépendant.
--   visible  : le client voit « 12 disponibles »
--   masque   : le client ne voit rien, le stock continue d'être décompté
-- Le suivi lui-même reste `track_stock`, qui existait déjà et n'est pas touché.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS stock_visible boolean NOT NULL DEFAULT true;

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_stock_visible_track_check;
-- Un produit dont le stock n'est pas suivi n'a rien à montrer : le drapeau n'a pas de sens, mais
-- on ne l'interdit pas (le marchand peut activer le suivi plus tard sans perdre son choix).
COMMENT ON COLUMN products.stock_visible IS
  'Afficher la quantité restante au client (si track_stock est vrai). Indépendant de l''établissement.';

-- ------------------------------------------------------------------ 2. RÉGLAGES PAR ÉTABLISSEMENT
-- Les paramètres demandés au point 5 (notifications, circuit de commandes) sont réglables par le
-- marchand, dans les limites fixées par le PDG. Une colonne JSONB suffit : pas de table en plus,
-- pas de jointure en plus, et un ajout de réglage ne demandera pas de migration.
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN venues.settings IS
  'Réglages de l''établissement : notifications (son, volume), circuit de commandes. '
  'Les clés absentes prennent la valeur par défaut du serveur.';

-- ------------------------------------------------------------------ 3. RÉGLAGES DE LA PLATEFORME
-- Valeurs par défaut imposées par le PDG. Elles vivent dans platform_settings, déjà en place.
INSERT INTO platform_settings (key, value, description) VALUES
  ('orders.flow', '"simple"', 'Circuit de commande : simple (Nouvelle → Acceptée → Servie) ou détaillé'),
  ('orders.sound_enabled', 'true', 'Alerte sonore à la réception d''une commande, par défaut'),
  ('orders.stock_visible_default', 'true', 'Nouveaux produits : afficher la quantité restante au client'),
  ('orders.phone_required', 'true', 'Le numéro de téléphone du client est obligatoire'),
  ('orders.allow_berth_table', 'false', 'Autoriser la saisie d''une table quand le QR est un QR général')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ 4. INDEX POUR LE TEMPS RÉEL
-- Le flux interroge « les commandes créées depuis X pour cet établissement ». Sans index, la
-- requête balaie toute la table : invisible aujourd'hui, sensible dans un an.
CREATE INDEX IF NOT EXISTS orders_venue_created_idx ON orders (venue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_venue_status_idx ON orders (venue_id, status) WHERE status IN ('pending', 'confirmed', 'preparing', 'ready');

-- ------------------------------------------------------------------ 5. TRACE DE LA SIMPLIFICATION
-- On note, sur chaque commande servie sans passage par la fiche d'encaissement, que le règlement a
-- été confirmé par le personnel. Cela évite d'inventer un paiement fictif et garde la comptabilité
-- honnête : « l'argent a été reçu, untel l'affirme, à telle heure ».
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS payment_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN orders.payment_confirmed_at IS
  'Instant où le personnel a confirmé avoir reçu le règlement (bouton « Servie »). '
  'Distinct de payments : aucun montant n''est inventé, seule la confirmation est datée.';
