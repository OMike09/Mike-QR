-- ============================================================================================
-- 024 — RÉGLAGES DU SERVICE PAR RÔLE (point 5 de la demande du 1er décembre 2026)
--
-- Objectif : que le marchand puisse décider, POUR SON ÉTABLISSEMENT, de ce que voit le client
-- (stock, téléphone, son des alertes), sans qu'il puisse toucher à une décision du PDG.
--
-- Cette migration est ADDITIVE : elle n'enlève aucune colonne, ne réécrit aucune donnée.
--   • une permission nouvelle `orders.settings` (réglages du service, déléguable) ;
--   • les rôles qui la détiennent par défaut ;
--   • `venues.settings` existe déjà (023) ; on lui pose un défaut explicite et documenté.
-- ============================================================================================

-- 1. Permission déléguable : « régler le service de mon établissement ».
INSERT INTO permissions (code, label, category, description)
VALUES ('orders.settings', 'Régler le service des commandes', 'orders',
        'Choisir la visibilité du stock, l''obligation du téléphone et l''alerte sonore de son établissement.')
ON CONFLICT (code) DO NOTHING;

-- 2. Attribution initiale. Le PDG n'en a pas besoin (il administre tout), les rôles de service non
--    plus : un serveur ne change pas les règles de l'établissement.
INSERT INTO role_permissions (role_code, permission_code)
SELECT r.code, 'orders.settings'
  FROM roles r
 WHERE r.code IN ('merchant', 'venue_manager')
ON CONFLICT DO NOTHING;

-- 3. Valeurs par défaut du service, écrites une fois pour toutes dans la table des réglages.
--    `ON CONFLICT DO NOTHING` : si le PDG a déjà choisi une valeur, elle est CONSERVÉE.
INSERT INTO platform_settings (key, value, description)
VALUES
  ('orders.flow', '"simple"'::jsonb, 'Circuit des commandes : simple (Nouvelle → Acceptée → Servie).'),
  ('orders.sound_enabled', 'true'::jsonb, 'Alerte sonore disponible sur les postes de service.'),
  ('orders.stock_visible_default', 'true'::jsonb, 'Stock affiché par défaut sur les produits nouvellement créés.'),
  ('orders.phone_required', 'true'::jsonb, 'Téléphone obligatoire pour envoyer une commande.'),
  ('orders.allow_berth_table', 'true'::jsonb, 'Autoriser le QR général (sans table) : le client choisit sa table.'),
  ('features.stock_visible', 'true'::jsonb, 'Interrupteur PDG : affichage du stock côté client.'),
  ('features.realtime_orders', 'true'::jsonb, 'Interrupteur PDG : notifications temps réel des commandes.'),
  ('features.public_ordering', 'true'::jsonb, 'Interrupteur PDG : commande publique par QR.')
ON CONFLICT (key) DO NOTHING;

-- 4. Défaut cohérent pour un établissement neuf : aucune clé n'est inventée à la lecture,
--    le service lit `venues.settings` avec repli sur les valeurs ci-dessus.
ALTER TABLE venues ALTER COLUMN settings SET DEFAULT '{}'::jsonb;

-- 5. Index utile : les trois vues lisent « les commandes du jour » d'un établissement.
CREATE INDEX IF NOT EXISTS orders_venue_served_idx ON orders (venue_id, served_at DESC);
