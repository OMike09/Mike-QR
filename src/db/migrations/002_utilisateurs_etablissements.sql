-- ============================================================================================
-- 002 — UTILISATEURS, ÉTABLISSEMENTS, PERSONNEL, SESSIONS.
-- Règle d'or : tout ce qui est commercial porte `venue_id`. L'isolation entre commerçants est
-- assurée par la structure (clés étrangères + politiques) et vérifiée par les tests.
-- ============================================================================================

-- ------------------------------------------------------------------ utilisateurs
-- Un seul tableau d'utilisateurs pour TOUS les profils (PDG, gestionnaire, marchand, gérant,
-- serveur, serveuse, client). Les différences de droits viennent des rôles et des rattachements,
-- pas de tables séparées : cela évite les duplications de comptes et de mots de passe.
CREATE TABLE users (
  id                    identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 email_normalise,                       -- un client peut commander sans compte
  username              citext,                                 -- identifiant court (marchand, personnel)
  display_name          libelle NOT NULL,
  phone                 telephone NOT NULL DEFAULT '',
  password_hash         text,                                   -- NULL = aucun mot de passe (accès par lien/jeton)
  password_algo         code_court NOT NULL DEFAULT 'bcrypt',
  password_updated_at   timestamptz,
  must_change_password  boolean NOT NULL DEFAULT false,
  status                code_court NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','active','suspended','blocked','archived')),
  status_reason         text NOT NULL DEFAULT '',
  locale                code_court NOT NULL DEFAULT 'fr-CI',
  timezone              code_court NOT NULL DEFAULT 'Africa/Abidjan',
  last_login_at         timestamptz,
  failed_login_count    integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until          timestamptz,
  email_verified_at     timestamptz,
  phone_verified_at     timestamptz,
  is_platform_admin     boolean NOT NULL DEFAULT false,         -- PDG uniquement, contrôlé en base
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  CONSTRAINT users_identite_unique CHECK (email IS NOT NULL OR username IS NOT NULL),
  CONSTRAINT users_hash_format CHECK (password_hash IS NULL OR length(password_hash) BETWEEN 20 AND 255),
  CONSTRAINT users_archived_coherent CHECK (deleted_at IS NULL OR status = 'archived')
);

-- Unicité insensible à la casse, limitée aux comptes vivants : un compte supprimé libère son
-- identifiant et son e-mail sans casser l'historique.
CREATE UNIQUE INDEX users_email_unique ON users (email) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_username_unique ON users (username) WHERE username IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX users_status_idx ON users (status) WHERE deleted_at IS NULL;
CREATE INDEX users_platform_admin_idx ON users (id) WHERE is_platform_admin;

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Rôle principal d'un utilisateur (un seul par utilisateur : le profil métier).
CREATE TABLE user_roles (
  user_id     identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code   code_court NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  granted_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, role_code)
);

-- Surcharges individuelles : le PDG peut accorder ou retirer une permission précise sans changer
-- le rôle. `allowed = false` retire une permission que le rôle accorderait.
CREATE TABLE user_permissions (
  user_id          identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_code  code_court NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  allowed          boolean NOT NULL,
  reason           text NOT NULL DEFAULT '',
  granted_by       identifiant REFERENCES users(id) ON DELETE SET NULL,
  granted_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_code)
);

-- ------------------------------------------------------------------ établissements
-- Un commerçant (marchand) possède un ou plusieurs établissements. Le vocabulaire reste neutre
-- pour accueillir demain boutiques, hôtels, fast-foods : le type est une donnée, pas une table.
CREATE TABLE venues (
  id                identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          identifiant NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name              libelle NOT NULL,
  slug              code_court NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,60}$'),
  venue_type        code_court NOT NULL DEFAULT 'maquis'
                    CHECK (venue_type IN ('maquis','bar','restaurant','fast_food','cafe','shop','store','hotel','other')),
  description       text NOT NULL DEFAULT '',
  city              code_court NOT NULL DEFAULT 'Abidjan',
  address           text NOT NULL DEFAULT '',
  phone             telephone NOT NULL DEFAULT '',
  currency          char(3) NOT NULL DEFAULT 'XOF' CHECK (currency ~ '^[A-Z]{3}$'),
  timezone          code_court NOT NULL DEFAULT 'Africa/Abidjan',
  status            code_court NOT NULL DEFAULT 'active'
                    CHECK (status IN ('pending','active','suspended','closed')),
  -- Interrupteur global du commerçant : coupe la prise de commande sans effacer le menu.
  ordering_enabled  boolean NOT NULL DEFAULT true,
  settings          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);
CREATE UNIQUE INDEX venues_slug_unique ON venues (slug) WHERE deleted_at IS NULL;
CREATE INDEX venues_owner_idx ON venues (owner_id) WHERE deleted_at IS NULL;
CREATE TRIGGER venues_updated_at BEFORE UPDATE ON venues
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Rattachement d'un utilisateur à un établissement, avec son rôle DANS cet établissement.
-- C'est cette table qui rend l'isolation vérifiable : sans ligne ici (ou sans être propriétaire),
-- un utilisateur n'a aucun accès aux données de l'établissement.
CREATE TABLE venue_members (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id     identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code   code_court NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  status      code_court NOT NULL DEFAULT 'active'
              CHECK (status IN ('invited','active','suspended','removed')),
  employee_code code_court NOT NULL DEFAULT '',       -- ex. « Serveuse 1 », affiché en salle
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,     -- surcharges propres au rattachement
  invited_at  timestamptz NOT NULL DEFAULT now(),
  joined_at   timestamptz,
  removed_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, user_id)
);
CREATE INDEX venue_members_user_idx ON venue_members (user_id) WHERE status <> 'removed';
CREATE INDEX venue_members_venue_idx ON venue_members (venue_id) WHERE status <> 'removed';
CREATE TRIGGER venue_members_updated_at BEFORE UPDATE ON venue_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------------ sessions serveur
-- Le cookie ne contient qu'un identifiant opaque ; l'état réel est ici, donc une session peut
-- être révoquée instantanément (suspension, changement de mot de passe, « déconnecter partout »).
CREATE TABLE sessions (
  id              identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      jeton_hash NOT NULL UNIQUE,          -- SHA-256 du jeton porté par le cookie
  venue_id        identifiant REFERENCES venues(id) ON DELETE SET NULL,  -- établissement actif
  user_agent      text NOT NULL DEFAULT '',
  ip_hash         jeton_hash,                          -- jamais l'IP en clair
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at      timestamptz,
  revoked_reason  code_court NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expiry_idx ON sessions (absolute_expires_at) WHERE revoked_at IS NULL;

-- Jetons à usage unique : réinitialisation de mot de passe, activation d'un membre, invitation.
-- Seule l'empreinte est stockée ; le jeton en clair n'existe que dans le lien envoyé.
CREATE TABLE one_time_tokens (
  id           identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      identifiant REFERENCES users(id) ON DELETE CASCADE,
  purpose      code_court NOT NULL CHECK (purpose IN ('password_reset','member_activation','email_verification','invitation')),
  token_hash   jeton_hash NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX one_time_tokens_user_idx ON one_time_tokens (user_id, purpose) WHERE used_at IS NULL;

-- Historique des tentatives de connexion (protection contre la force brute, sans stocker l'IP).
CREATE TABLE login_attempts (
  id          bigserial PRIMARY KEY,
  identifier  citext NOT NULL,          -- identifiant ou e-mail essayé
  success     boolean NOT NULL,
  reason      code_court NOT NULL DEFAULT '',
  ip_hash     jeton_hash,
  user_agent  text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_identifier_idx ON login_attempts (identifier, created_at DESC);
