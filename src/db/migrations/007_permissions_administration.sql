-- Phase 2 — permissions fines de l'administration.
-- On AJOUTE des droits précis (aucun droit existant n'est retiré ni renommé).
-- Le gestionnaire de plateforme reste à zéro droit par défaut : chaque permission est
-- accordée nommément par le PDG.

INSERT INTO permissions (code, label, category, description) VALUES
  ('merchants.view',          'Consulter les commerçants',        'commerçants', 'Voir la liste et la fiche détaillée des commerçants.'),
  ('merchants.validate',      'Valider les commerçants',          'commerçants', 'Accepter une inscription en attente.'),
  ('merchants.refuse',        'Refuser les commerçants',          'commerçants', 'Refuser une inscription, avec motif obligatoire.'),
  ('merchants.suspend',       'Suspendre les commerçants',        'commerçants', 'Suspendre ou réactiver un compte commerçant.'),
  ('merchants.archive',       'Supprimer un commerçant',          'commerçants', 'Archivage sécurisé : aucune commande ni historique supprimé.'),
  ('managers.view',           'Consulter les gestionnaires',      'gestionnaires', 'Voir la liste des gestionnaires de plateforme.'),
  ('managers.create',         'Créer un gestionnaire',            'gestionnaires', 'Créer un compte de gestionnaire.'),
  ('managers.edit',           'Modifier un gestionnaire',         'gestionnaires', 'Modifier les informations d''un gestionnaire.'),
  ('managers.suspend',        'Suspendre un gestionnaire',        'gestionnaires', 'Suspendre, réactiver ou réinitialiser l''accès.'),
  ('managers.permissions',   'Attribuer des permissions',        'gestionnaires', 'Accorder ou retirer des permissions à un gestionnaire.'),
  ('qr.view_all',             'Consulter tous les QR codes',      'qr', 'Voir les QR de tous les établissements.'),
  ('stats.view_platform',     'Consulter les statistiques',       'statistiques', 'Tableau de bord général et statistiques par établissement.'),
  ('announcements.manage',    'Gérer les annonces',               'annonces', 'Créer, publier et suivre les annonces.'),
  ('audit.view',              'Consulter les historiques',        'historique', 'Consulter le journal d''activité.'),
  ('support.manage',          'Gérer l''assistance',              'assistance', 'Traiter les demandes d''assistance.'),
  ('settings.branding',       'Personnaliser l''application',     'paramètres', 'Nom, logo, couleurs, contact.'),
  ('settings.general',        'Configurer les paramètres généraux','paramètres', 'Réglages commerciaux et fonctionnels.')
ON CONFLICT (code) DO NOTHING;

-- Aucune attribution automatique : le gestionnaire de plateforme n'obtient rien ici.
-- Le PDG dispose de tout par construction (is_platform_admin).

-- Table de suivi des demandes d'assistance (nécessaire au droit support.manage).
CREATE TABLE IF NOT EXISTS support_requests (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant REFERENCES venues(id) ON DELETE CASCADE,
  user_id     identifiant REFERENCES users(id) ON DELETE SET NULL,
  subject     libelle NOT NULL,
  message     text NOT NULL DEFAULT '',
  status      code_court NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','closed')),
  handled_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_requests_statut_idx ON support_requests (status, created_at DESC);

-- Le PDG existant doit être enregistré comme compte principal protégé.
INSERT INTO platform_owners (user_id)
SELECT id FROM users WHERE is_platform_admin AND deleted_at IS NULL
ON CONFLICT DO NOTHING;
