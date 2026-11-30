-- ============================================================================================
-- 015 — PERMISSIONS DE LA PHASE 6.5.
--
-- Migration ADDITIVE : de nouvelles permissions sont créées, aucune n'est retirée ni renommée.
-- Les anciennes restent valides : un gestionnaire déjà autorisé ne perd aucun droit.
--
-- Principe inchangé depuis la migration 007 : un gestionnaire ne reçoit RIEN par défaut. Les
-- permissions existent, le PDG les accorde nommément. Le PDG, lui, passe par construction.
-- ============================================================================================

INSERT INTO permissions (code, label, category, description) VALUES
  ('accounts.view',           'Consulter tous les comptes',        'comptes',
   'Voir la liste et la fiche de tous les comptes, quel que soit leur rôle.'),
  ('accounts.edit',           'Modifier les comptes',              'comptes',
   'Modifier le nom, l’e-mail, le téléphone d’un compte.'),
  ('accounts.reset_password', 'Réinitialiser un accès',            'comptes',
   'Générer un mot de passe provisoire et imposer son changement.'),
  ('accounts.suspend',        'Suspendre un compte',               'comptes',
   'Activer, suspendre ou réactiver un compte.'),
  ('staff.quotas',            'Définir les quotas de personnel',   'comptes',
   'Fixer le nombre maximal de gérants et de serveurs par établissement.'),
  ('qr.public_revoke',        'Révoquer un QR public',             'QR codes',
   'Suspendre ou révoquer le QR public d’un établissement.'),
  ('stock.view',              'Consulter les stocks',              'catalogue',
   'Voir les quantités, les ventes et les ruptures d’un établissement.'),
  ('stock.adjust',            'Ajuster les stocks',                'catalogue',
   'Réapprovisionner ou corriger une quantité, avec motif.')
ON CONFLICT (code) DO NOTHING;

-- Les catégories d'affichage : on complète celles qui existent déjà, sans les réécrire.
UPDATE permissions SET category = 'comptes' WHERE code IN ('managers.view', 'managers.create', 'managers.edit',
  'managers.suspend', 'managers.permissions') AND category <> 'comptes';

COMMENT ON COLUMN permissions.category IS
  'Famille d''affichage : commerçants, comptes, QR codes, catalogue, statistiques, plateforme…';

-- ------------------------------------------------------------------ attribution par rôle
-- Les nouveaux droits ne sont PAS accordés aux gestionnaires de plateforme : le PDG les attribue.
-- En revanche, les rôles D'ÉTABLISSEMENT en ont besoin pour travailler, et ils les avaient déjà
-- implicitement (l'écran de stock et le QR public s'appuient sur des routes déjà réservées à eux).
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'merchant', code FROM permissions WHERE code IN ('stock.view', 'stock.adjust')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT 'venue_manager', code FROM permissions WHERE code IN ('stock.view', 'stock.adjust')
ON CONFLICT DO NOTHING;

-- Le serveur (waiter/waitress) consulte le stock pour savoir ce qu'il peut servir, sans l'ajuster.
INSERT INTO role_permissions (role_code, permission_code)
SELECT role, code FROM (VALUES ('waiter'),('waitress')) AS r(role), permissions
WHERE code IN ('stock.view')
ON CONFLICT DO NOTHING;
