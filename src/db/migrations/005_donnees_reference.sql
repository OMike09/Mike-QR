-- ============================================================================================
-- 005 — DONNÉES DE RÉFÉRENCE : rôles, permissions, plans.
-- Le catalogue des permissions est la source de vérité du code (src/modules/permissions/catalog.js) ;
-- ce fichier ne fait que les enregistrer pour permettre les clés étrangères.
-- ============================================================================================

INSERT INTO roles (code, label, scope, description) VALUES
  ('platform_admin',  'Administrateur général',        'platform', 'Contrôle global de la plateforme.'),
  ('platform_manager','Gestionnaire de plateforme',    'platform', 'Droits délégués par le PDG, limités à ce qui est accordé.'),
  ('merchant',        'Marchand (propriétaire)',       'venue',    'Propriétaire d''un ou plusieurs établissements.'),
  ('venue_manager',   'Gérant général d''établissement','venue',    'Dirige l''établissement au quotidien.'),
  ('waiter',          'Serveur',                        'staff',    'Prend les commandes, gère les tables.'),
  ('waitress',        'Serveuse',                       'staff',    'Prend les commandes, gère les tables.'),
  ('customer',        'Client',                         'customer', 'Consulte le menu et commande, avec ou sans compte.')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description;

INSERT INTO permissions (code, label, category) VALUES
  -- Plateforme
  ('platform.manage_users',        'Créer et gérer tous les comptes',           'plateforme'),
  ('platform.manage_venues',       'Créer et gérer tous les établissements',    'plateforme'),
  ('platform.manage_managers',     'Créer et gérer les gestionnaires',          'plateforme'),
  ('platform.view_audit',          'Consulter le journal global',               'plateforme'),
  ('platform.manage_settings',     'Modifier les paramètres de la plateforme',  'plateforme'),
  ('platform.impersonate',         'Ouvrir le compte d''un utilisateur',         'plateforme'),
  -- Établissement
  ('venue.view',                   'Voir l''établissement',                      'etablissement'),
  ('venue.update',                 'Modifier l''établissement',                  'etablissement'),
  ('venue.manage_staff',           'Gérer le personnel',                        'etablissement'),
  ('venue.manage_settings',        'Modifier les réglages',                     'etablissement'),
  ('venue.manage_qr',              'Créer et imprimer les QR',                  'etablissement'),
  ('venue.view_stats',             'Voir les statistiques',                     'etablissement'),
  -- Catalogue
  ('catalog.view',                 'Voir le menu',                              'catalogue'),
  ('catalog.manage',               'Créer et modifier catégories et produits',  'catalogue'),
  ('catalog.delete',               'Supprimer un produit ou une catégorie',     'catalogue'),
  -- Tables
  ('tables.view',                  'Voir les tables',                           'tables'),
  ('tables.manage',                'Créer et modifier les tables',              'tables'),
  ('tables.occupy',                'Ouvrir une table',                          'tables'),
  ('tables.release',               'Libérer une table',                         'tables'),
  -- Commandes
  ('orders.view',                  'Voir les commandes',                        'commandes'),
  ('orders.create',                'Prendre une commande',                      'commandes'),
  ('orders.update_status',         'Faire avancer une commande',               'commandes'),
  ('orders.cancel',                'Annuler une commande',                      'commandes'),
  -- Paiements
  ('payments.view',                'Voir les paiements',                        'paiements'),
  ('payments.record',              'Enregistrer un paiement reçu',              'paiements'),
  ('payments.confirm',             'Confirmer un paiement (rôle encadrant)',    'paiements'),
  ('payments.refund',              'Rembourser',                                'paiements'),
  -- Notifications / divers
  ('notifications.view',           'Voir ses notifications',                    'notifications'),
  ('qr.scan_public',               'Accéder au menu par QR (public)',           'public')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, category = EXCLUDED.category;

-- Rôle → permissions. Le PDG n'a pas besoin de lignes : il est contrôlé par users.is_platform_admin.
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'merchant', code FROM permissions
WHERE code IN ('venue.view','venue.update','venue.manage_staff','venue.manage_settings','venue.manage_qr',
               'venue.view_stats','catalog.view','catalog.manage','catalog.delete','tables.view','tables.manage',
               'tables.occupy','tables.release','orders.view','orders.create','orders.update_status','orders.cancel',
               'payments.view','payments.record','payments.confirm','payments.refund','notifications.view')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT 'venue_manager', code FROM permissions
WHERE code IN ('venue.view','venue.manage_staff','venue.manage_settings','venue.manage_qr','venue.view_stats',
               'catalog.view','catalog.manage','tables.view','tables.manage','tables.occupy','tables.release',
               'orders.view','orders.create','orders.update_status','orders.cancel','payments.view','payments.record',
               'notifications.view')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT role, code FROM (VALUES ('waiter'),('waitress')) AS r(role), permissions
WHERE code IN ('venue.view','catalog.view','tables.view','tables.occupy','tables.release','orders.view',
               'orders.create','orders.update_status','payments.view','payments.record','notifications.view')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT 'customer', code FROM permissions WHERE code IN ('qr.scan_public','notifications.view')
ON CONFLICT DO NOTHING;

-- Le gestionnaire de plateforme ne reçoit RIEN par défaut : tout est accordé explicitement par le PDG
-- (principe du moindre privilège, corrigé par rapport à l'ancienne application où les droits
-- étaient accordés par défaut).

INSERT INTO plans (code, label, price_xof, limits) VALUES
  ('essai',     'Essai 30 jours',  0,      '{"max_venues":1,"max_staff":5,"max_products":30,"features":["menu","qr","orders"]}'),
  ('standard',  'Standard',        15000,  '{"max_venues":2,"max_staff":25,"max_products":300,"features":["menu","qr","orders","tables","payments","stats"]}'),
  ('entreprise','Entreprise',      45000,  '{"max_venues":10,"max_staff":200,"max_products":5000,"features":["menu","qr","orders","tables","payments","stats","multi_venues","exports"]}')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, price_xof = EXCLUDED.price_xof, limits = EXCLUDED.limits;

INSERT INTO platform_settings (key, value, description) VALUES
  ('branding', '{"name":"MikeDigital QR","supportEmail":"","supportPhone":""}', 'Nom public et contacts de support'),
  ('security', '{"sessionIdleMinutes":30,"sessionMaxHours":12,"loginMaxAttempts":8,"accountLockMinutes":15}', 'Politique de sécurité appliquée'),
  ('features', '{"regions":["CI"],"languages":["fr"]}', 'Capacités activées')
ON CONFLICT (key) DO NOTHING;
