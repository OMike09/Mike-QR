-- ============================================================================================
-- 014 — PHASE 6.5 : contrôle des comptes, charte étendue, QR public, quotas de personnel,
--       stocks fiables, mode de service des produits.
--
-- Migration ADDITIVE : elle ajoute des colonnes, des valeurs de contraintes et des données
-- CALCULÉES à partir de l'existant. Aucune table supprimée, aucune ligne effacée, aucune valeur
-- existante réécrite autrement que par des DEFAULT sûrs.
-- ============================================================================================

-- ------------------------------------------------------------------ 1. mode de service
-- Deux parcours coexistent désormais :
--   • direct    → boissons, sucreries : nouvelle commande → servie → payée. Pas de préparation.
--   • prepared  → plats, grillades : nouvelle → préparation → prête → servie → payée.
-- Le mode se choisit AU PRODUIT, avec un héritage PAR CATÉGORIE : le marchand ne saisit donc
-- chaque fois que ce qui diffère. Défaut : 'prepared' (le parcours historique, le plus prudent).
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS service_mode code_court NOT NULL DEFAULT 'prepared';
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_service_mode_check;
ALTER TABLE products ADD CONSTRAINT products_service_mode_check
  CHECK (service_mode IN ('direct', 'prepared'));

ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS service_mode code_court NOT NULL DEFAULT '';
ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_service_mode_check;
ALTER TABLE categories ADD CONSTRAINT categories_service_mode_check
  CHECK (service_mode IN ('', 'direct', 'prepared'));

COMMENT ON COLUMN products.service_mode IS
  'Mode de service : direct (boisson servie aussitôt) ou prepared (plat à préparer). Hérite de la catégorie.';

-- ------------------------------------------------------------------ 2. affichage du stock côté client
-- Le marchand choisit ce que le client voit : 'disponible' (seulement disponible/indisponible, le
-- défaut) ou 'exact' (la quantité restante). Le stock exact n'est jamais exposé sans cet accord.
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS stock_display code_court NOT NULL DEFAULT 'disponible';
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_stock_display_check;
ALTER TABLE venues ADD CONSTRAINT venues_stock_display_check
  CHECK (stock_display IN ('disponible', 'exact'));

-- ------------------------------------------------------------------ 3. quotas de personnel
-- Limites par établissement, modifiables par le PDG ou un gestionnaire autorisé.
-- NULL = aucune limite (comportement d'avant la phase 6.5 : rien ne casse).
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS max_managers integer,
  ADD COLUMN IF NOT EXISTS max_servers  integer;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_quotas_coherents;
ALTER TABLE venues ADD CONSTRAINT venues_quotas_coherents
  CHECK ((max_managers IS NULL OR max_managers >= 0) AND (max_servers IS NULL OR max_servers >= 0));

COMMENT ON COLUMN venues.max_managers IS 'Nombre maximal de gérants (venue_manager). NULL = pas de limite.';
COMMENT ON COLUMN venues.max_servers  IS 'Nombre maximal de serveurs (waiter). NULL = pas de limite.';

-- ------------------------------------------------------------------ 4. QR public de l'établissement
-- Jusqu'ici un QR n'existait que POUR UNE TABLE. Le marchand peut désormais générer LE QR de son
-- établissement : une seule porte d'entrée, qui ne désigne aucune table.
--
-- Décision de schéma : le QR public de l'établissement est un `qr_codes` avec `service_point_id`
-- NULL — la colonne était déjà prévue pour cela (un établissement peut avoir un QR « comptoir »).
-- On ajoute seulement de quoi le distinguer et le tracer, sans créer une seconde table qui
-- dupliquerait les mêmes règles (unicité, révocation, statistiques de scan).
-- La colonne `kind` existe depuis la migration 004 et autorise déjà 'venue'. On ne la
-- redéfinit pas : on AJOUTE ce qui manquait pour qu'un QR public ait un cycle de vie complet.
ALTER TABLE qr_codes
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by identifiant REFERENCES users(id) ON DELETE SET NULL;

-- PAS d'index unique sur (venue_id) pour les QR publics : des données existantes peuvent
-- légitimement porter deux affiches d'établissement (entrée + terrasse), et une migration ne doit
-- jamais échouer sur des données qu'elle n'a pas créées. La règle « un seul QR public actif à la
-- fois » est appliquée par le service (module qr/public.js), qui refuse d'en générer un second
-- tant que le premier n'est pas révoqué.
DROP INDEX IF EXISTS qr_codes_un_par_venue;

COMMENT ON COLUMN qr_codes.kind IS
  'table = QR d''une table ; venue = QR public de l''établissement ; menu/product = usages antérieurs.';

-- ------------------------------------------------------------------ 5. traçabilité des réinitialisations
-- Le PDG peut réinitialiser un mot de passe : l'opération doit laisser une trace exploitable
-- (qui, quand, sur quel compte, avec quel motif) — sans jamais stocker le mot de passe.
CREATE TABLE IF NOT EXISTS password_resets (
  id            bigserial PRIMARY KEY,
  user_id       identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id      identifiant REFERENCES users(id) ON DELETE SET NULL,
  actor_label   text NOT NULL DEFAULT '',
  mode          code_court NOT NULL DEFAULT 'temporaire',
  temp_password boolean NOT NULL DEFAULT false,
  must_change   boolean NOT NULL DEFAULT true,
  reason        text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT password_resets_mode_check CHECK (mode IN ('temporaire', 'provisoire', 'auto_service'))
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id, created_at DESC);

COMMENT ON TABLE password_resets IS
  'Journal des réinitialisations d''accès. Ne contient AUCUN mot de passe : seulement qui a agi, quand et pourquoi.';

-- ------------------------------------------------------------------ 6. contraintes de cohérence ajoutées
-- Un QR d'établissement ne peut pas être rattaché à une table.
ALTER TABLE qr_codes DROP CONSTRAINT IF EXISTS qr_codes_venue_sans_table;
ALTER TABLE qr_codes ADD CONSTRAINT qr_codes_venue_sans_table
  CHECK (kind <> 'venue' OR service_point_id IS NULL);

-- ------------------------------------------------------------------ 7. drapeaux de contrôle des comptes
-- Le PDG peut modifier un compte sans passer par un écran spécialisé : on trace l'origine.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_admin_change_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_admin_change_by identifiant REFERENCES users(id) ON DELETE SET NULL;

-- ------------------------------------------------------------------ 8. vue de rentabilité du stock
-- Lecture seule : quantités entrées, sorties (ventes), restantes et ventes par produit.
-- Aucune donnée dupliquée : tout est recalculé à partir des mouvements, qui sont la source.
CREATE OR REPLACE VIEW v_stock_par_produit AS
SELECT p.id            AS product_id,
       p.venue_id,
       p.name,
       p.track_stock,
       p.stock_quantity,
       COALESCE(sorties.vendus, 0)  AS vendus,
       COALESCE(entrees.entrees, 0) AS entrees,
       COALESCE(ajust.ajustements, 0) AS ajustements
  FROM products p
  LEFT JOIN (
        SELECT product_id, SUM(-delta)::integer AS vendus
          FROM stock_movements WHERE reason = 'order' GROUP BY product_id
       ) sorties ON sorties.product_id = p.id
  LEFT JOIN (
        SELECT product_id, SUM(delta)::integer AS entrees
          FROM stock_movements WHERE reason IN ('restock') GROUP BY product_id
       ) entrees ON entrees.product_id = p.id
  LEFT JOIN (
        SELECT product_id, SUM(delta)::integer AS ajustements
          FROM stock_movements WHERE reason IN ('adjustment', 'loss', 'cancel') GROUP BY product_id
       ) ajust ON ajust.product_id = p.id
 WHERE p.deleted_at IS NULL;

-- ------------------------------------------------------------------ 9. réglages de la charte étendue
-- Sept couleurs demandées (fond, secondaire, boutons, menus/cartes, écritures, titres,
-- notifications) en plus des trois historiques. Les clés sont ajoutées avec les valeurs
-- DÉJÀ en production : l'application ne change donc pas d'apparence à la migration.
INSERT INTO platform_settings (key, value, description) VALUES
  ('brand.surface_color',     '"#16223a"'::jsonb, 'Couleur des cartes, menus et surfaces'),
  ('brand.text_color',        '"#f8fafc"'::jsonb, 'Couleur des écritures'),
  ('brand.heading_color',     '"#ffffff"'::jsonb, 'Couleur des titres'),
  ('brand.notification_color','"#22c55e"'::jsonb, 'Couleur des notifications et indicateurs')
ON CONFLICT (key) DO NOTHING;

-- Les valeurs ci-dessus ne sont valables que pour la charte sombre par défaut. Sur une base dont
-- la charte a été personnalisée (fond clair), on recalcule des valeurs lisibles : le texte et les
-- titres suivent la luminance du fond, la surface est une nuance du fond.
UPDATE platform_settings s
   SET value = CASE s.key
                 WHEN 'brand.text_color'    THEN to_jsonb('#0f172a'::text)
                 WHEN 'brand.heading_color' THEN to_jsonb('#0f172a'::text)
                 WHEN 'brand.surface_color' THEN to_jsonb('#e2e8f0'::text)
               END
  FROM platform_settings f
 WHERE f.key = 'brand.background_color'
   AND s.key IN ('brand.text_color', 'brand.heading_color', 'brand.surface_color')
   AND (f.value #>> '{}') ~ '^#[0-9a-fA-F]{6}$'
   -- luminance approx. : un fond clair commence par un canal rouge élevé (heuristique suffisante
   -- pour les palettes réellement utilisées ; l'application recalcule de toute façon le contraste).
   AND ('x' || substr(f.value #>> '{}', 2, 6))::bit(24)::int > 8388608;
