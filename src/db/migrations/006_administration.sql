-- Phase 2 — administration générale et gestionnaires.
-- Aucune table de la phase 1 n'est reconstruite : on étend uniquement ce qui manque.
--   * statut « refusé » des inscriptions (users.status) ;
--   * scans de QR distincts des simples rechargements (visitor_key) ;
--   * annonces et suivi de lecture ;
--   * réglages de la plateforme typés (branding, contact, sécurité) ;
--   * protection du compte principal par des triggers, pas seulement par du code.

-- ------------------------------------------------------------------ 1. statut « refused »
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
  CHECK (status IN ('pending','active','refused','suspended','blocked','archived'));

-- ------------------------------------------------------------------ 2. scans : visiteur distinct
-- Un scan est une OUVERTURE de menu. Un simple rechargement de page (même visiteur, même QR,
-- même session de visite) ne crée pas un nouveau scan : la clé visiteur est déposée en cookie
-- et l'unicité est garantie par un index partiel sur (qr_code_id, visitor_key).
ALTER TABLE qr_scans ADD COLUMN visitor_key varchar(64);
ALTER TABLE qr_scans ADD COLUMN is_repeat boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX qr_scans_unique_visiteur
  ON qr_scans (qr_code_id, visitor_key)
  WHERE visitor_key IS NOT NULL AND is_repeat = false;
CREATE INDEX qr_scans_visiteur_idx ON qr_scans (venue_id, scanned_at DESC) WHERE is_repeat = false;

-- ------------------------------------------------------------------ 3. annonces
CREATE TABLE announcements (
  id             identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  title          libelle NOT NULL,
  body           text NOT NULL,
  image_url      text NOT NULL DEFAULT '',
  -- Ciblage : audience globale (tous les commerçants, tous les gestionnaires)
  -- ou liste explicite d'établissements.
  audience       code_court NOT NULL DEFAULT 'merchants'
                 CHECK (audience IN ('merchants','managers','selected_venues')),
  published_at   timestamptz,
  expires_at     timestamptz,
  status         code_court NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft','published','archived')),
  created_by     identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT annonces_dates_coherentes CHECK (expires_at IS NULL OR published_at IS NULL OR expires_at > published_at)
);
CREATE INDEX announcements_statut_idx ON announcements (status, published_at DESC);

CREATE TABLE announcement_venues (
  announcement_id identifiant NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  venue_id        identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  PRIMARY KEY (announcement_id, venue_id)
);

CREATE TABLE announcement_reads (
  announcement_id identifiant NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id         identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, user_id)
);

-- ------------------------------------------------------------------ 4. réglages typés
-- platform_settings existait déjà (clé/valeur jsonb). On y range le branding, le contact et
-- les paramètres de sécurité ; le tableau ci-dessous documente les clés attendues et leurs
-- valeurs par défaut. Aucune donnée réelle n'est écrasée (ON CONFLICT DO NOTHING).
INSERT INTO platform_settings (key, value, description) VALUES
  ('brand.name',          '"MikeDigital"'::jsonb,                          'Nom public de la plateforme'),
  ('brand.logo_url',      '"/icons/icone.svg"'::jsonb,                     'Logo affiché (chemin local ou URL https)'),
  ('brand.accent_color',  '"#f59e0b"'::jsonb,                              'Couleur d''accent (contraste vérifié côté serveur)'),
  ('brand.background_color', '"#0f172a"'::jsonb,                           'Couleur de fond'),
  ('contact.email',       '"contact@mikedigital.com"'::jsonb,              'Adresse de contact publique'),
  ('contact.phone',       '""'::jsonb,                                     'Téléphone de contact public'),
  ('contact.address',     '""'::jsonb,                                     'Adresse postale'),
  ('security.session_idle_minutes', '30'::jsonb,                           'Déconnexion après inactivité (minutes)'),
  ('security.session_max_hours', '12'::jsonb,                              'Durée maximale absolue d''une session (heures)'),
  ('security.max_login_attempts', '8'::jsonb,                              'Tentatives avant verrouillage'),
  ('security.lock_minutes', '15'::jsonb,                                   'Durée du verrouillage (minutes)'),
  ('commerce.price_style', '"rouge_italique"'::jsonb,                      'Style des prix (rouge_italique par défaut)'),
  ('commerce.currency',   '"XOF"'::jsonb,                                  'Devise d''affichage')
ON CONFLICT (key) DO NOTHING;

-- Clé d'unicité nécessaire si elle n'existe pas (elle existe en phase 1 : key est PRIMARY KEY).
-- On protège toutefois les réglages marqués « réservés PDG » par une table de métadonnées.
CREATE TABLE IF NOT EXISTS platform_setting_guards (
  key         libelle PRIMARY KEY REFERENCES platform_settings(key) ON DELETE CASCADE,
  admin_only  boolean NOT NULL DEFAULT true
);
INSERT INTO platform_setting_guards (key, admin_only)
SELECT key, true FROM platform_settings WHERE key LIKE 'security.%' OR key LIKE 'brand.%'
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------ 5. protection du compte principal
-- Le PDG fondateur ne peut être ni supprimé, ni rétrogradé, ni suspendu, même par une requête SQL
-- directe. La règle est portée par des triggers : elle ne dépend d'aucun chemin de code.
CREATE TABLE IF NOT EXISTS platform_owners (
  user_id    identifiant PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION proteger_compte_principal() RETURNS trigger AS $$
BEGIN
  IF OLD.is_platform_admin AND EXISTS (SELECT 1 FROM platform_owners o WHERE o.user_id = OLD.id) THEN
    IF NEW.is_platform_admin IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être rétrogradé.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'active' THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être suspendu ni archivé.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être supprimé.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_protege_compte_principal ON users;
CREATE TRIGGER users_protege_compte_principal BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION proteger_compte_principal();

CREATE OR REPLACE FUNCTION interdire_suppression_compte_principal() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM platform_owners o WHERE o.user_id = OLD.id) THEN
    RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être supprimé.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_suppression_compte_principal ON users;
CREATE TRIGGER users_suppression_compte_principal BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION interdire_suppression_compte_principal();

CREATE OR REPLACE FUNCTION interdire_retrait_du_dernier_pdg() RETURNS trigger AS $$
BEGIN
  IF OLD.is_platform_admin AND NOT EXISTS (
        SELECT 1 FROM users u WHERE u.is_platform_admin AND u.id <> OLD.id AND u.deleted_at IS NULL AND u.status = 'active') THEN
    RAISE EXCEPTION 'Impossible de retirer le dernier administrateur général actif de la plateforme.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS user_roles_dernier_pdg ON user_roles;
CREATE TRIGGER user_roles_dernier_pdg BEFORE DELETE ON user_roles
  FOR EACH ROW EXECUTE FUNCTION interdire_retrait_du_dernier_pdg();
