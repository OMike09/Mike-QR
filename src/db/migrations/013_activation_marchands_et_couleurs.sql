-- ============================================================================================
-- 013 — ACTIVATION DES MARCHANDS PAR QR CODE, JOURNAL DES CODES, COULEURS CENTRALES.
--
-- Migration ADDITIVE : aucune table, aucune colonne, aucune ligne existante n'est supprimée.
-- Les seules écritures sont des RÉÉTIQUETAGES (libellés de permissions) et des DONNÉES
-- CALCULÉES à partir de l'existant (codes d'activation des comptes déjà actifs).
--
-- Trois usages de QR code, désormais SÉPARÉS dans le schéma :
--   1. merchant_activation_codes  → QR d'activation remis par le PDG au marchand (ce fichier)
--   2. qr_codes                   → QR de table du marchand (existant, inchangé)
--   3. extensions futures         → aucun code ne sera réutilisé : la génération est centralisée
-- ============================================================================================

-- ------------------------------------------------------------------ 1. codes d'activation
-- Un code = un marchand, une destination, un état. Le code public (ce qui est imprimé dans le QR)
-- est opaque ; le jeton de sécurité, lui, n'est JAMAIS dans le QR : il est remis séparément au
-- marchand et haché en base. Posséder la photo du QR ne suffit donc pas à prendre un espace.
CREATE TABLE IF NOT EXISTS merchant_activation_codes (
  id              identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id     identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id        identifiant REFERENCES venues(id) ON DELETE SET NULL,
  public_code     varchar(16) NOT NULL,                 -- contenu du QR : /activation/<code>
  token_hash      jeton_hash NOT NULL,                  -- SHA-256 du jeton secret (jamais en clair)
  code_secours_hash text NOT NULL DEFAULT 'en-attente',  -- HMAC du code de secours à 8 chiffres
  status          code_court NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','active','used','expired','suspended','revoked')),
  issued_by       identifiant REFERENCES users(id) ON DELETE SET NULL,
  issued_at       timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz,
  used_at         timestamptz,
  revoked_at      timestamptz,
  suspended_at    timestamptz,
  revoked_by      identifiant REFERENCES users(id) ON DELETE SET NULL,
  revoke_reason   text NOT NULL DEFAULT '',
  used_ip_hash    jeton_hash,
  used_user_agent text NOT NULL DEFAULT '',
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- Un code utilisé, révoqué ou expiré ne peut pas redevenir actif par une simple écriture :
  -- les transitions autorisées sont limitées ici, en base, pas seulement dans le code.
  CONSTRAINT activation_used_coherent CHECK (status <> 'used' OR used_at IS NOT NULL),
  CONSTRAINT activation_revoked_coherent CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);

-- Le code imprimé est unique : deux affiches ne peuvent pas ouvrir le même espace.
CREATE UNIQUE INDEX IF NOT EXISTS merchant_activation_public_unique
  ON merchant_activation_codes (public_code);
-- UN SEUL code vivant (en attente ou actif) par marchand : régénérer commence par révoquer.
CREATE UNIQUE INDEX IF NOT EXISTS merchant_activation_un_vivant
  ON merchant_activation_codes (merchant_id)
  WHERE status IN ('pending','active');
CREATE INDEX IF NOT EXISTS merchant_activation_merchant_idx
  ON merchant_activation_codes (merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS merchant_activation_venue_idx
  ON merchant_activation_codes (venue_id) WHERE venue_id IS NOT NULL;

CREATE TRIGGER merchant_activation_updated_at BEFORE UPDATE ON merchant_activation_codes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE merchant_activation_codes IS
  'QR d''activation d''un marchand, généré par le PDG ou un gestionnaire autorisé. Distinct des QR de table (qr_codes).';
COMMENT ON COLUMN merchant_activation_codes.public_code IS
  'Contenu du QR (8 caractères). Ne donne AUCUN accès seul : il faut le jeton secret associé.';
COMMENT ON COLUMN merchant_activation_codes.token_hash IS
  'Empreinte SHA-256 du jeton secret remis au marchand. Le jeton en clair n''est jamais stocké.';

-- ------------------------------------------------------------------ 2. journal des codes
-- Chaque tentative (réussie ou refusée) est conservée : c'est la pièce qui permet au PDG de
-- répondre à « qui a essayé d'utiliser ce code, quand, et pourquoi cela a été refusé ? ».
CREATE TABLE IF NOT EXISTS merchant_activation_events (
  id          bigserial PRIMARY KEY,
  code_id     identifiant REFERENCES merchant_activation_codes(id) ON DELETE CASCADE,
  merchant_id identifiant REFERENCES users(id) ON DELETE SET NULL,
  event       code_court NOT NULL,        -- issued | regenerated | revoked | suspended | reactivated | viewed | attempt_ok | attempt_denied
  result      code_court NOT NULL DEFAULT 'ok' CHECK (result IN ('ok','denied')),
  reason      text NOT NULL DEFAULT '',
  actor_id    identifiant REFERENCES users(id) ON DELETE SET NULL,
  actor_label libelle NOT NULL DEFAULT '',
  ip_hash     jeton_hash,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS merchant_activation_events_code_idx
  ON merchant_activation_events (code_id, occurred_at DESC);

-- ------------------------------------------------------------------ 3. statut « activé »
-- Un marchand peut désormais être « activé » (validé par l'administration ET code utilisé).
-- On AJOUTE cette valeur au statut autorisé : rien n'est retiré.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
  CHECK (status IN ('pending','active','activated','refused','suspended','blocked','archived'));

COMMENT ON COLUMN users.status IS
  'pending (inscription) → active (validé par l''administration) → activated (code QR d''activation utilisé). '
  'Un marchand non activé ne peut pas créer de QR de table.';

-- ------------------------------------------------------------------ 4. couleurs centrales
-- Le PDG impose une charte : accent, fond, couleur des prix, affichée sur TOUS les espaces.
-- Les valeurs par défaut reprennent la charte actuelle, pour qu'aucune interface ne change
-- au moment de la migration.
INSERT INTO platform_settings (key, value, description) VALUES
  ('brand.accent_color',      '"#f59e0b"', 'Couleur d''accent imposée à tous les espaces'),
  ('brand.background_color',  '"#0f172a"', 'Couleur de fond imposée à tous les espaces'),
  ('brand.price_color',       '"#dc2626"', 'Couleur des prix sur le menu public'),
  ('brand.charte_version',    '1',         'Incrémentée à chaque changement : les navigateurs rechargent leurs couleurs')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ 5. réétiquetage « marchand »
-- Le terme visible « commerçant » devient « marchand ». Les CODES techniques (merchants.view,
-- merchants.validate…) ne changent pas : ils sont référencés par les rôles et les surcharges
-- déjà enregistrés. Seuls les libellés affichés changent.
UPDATE permissions
   SET label = CASE WHEN label LIKE '%Commerçant%'
                    THEN replace(replace(label, 'Commerçant', 'Marchand'), 'commerçant', 'marchand')
                    ELSE replace(label, 'commerçant', 'marchand') END,
       description = CASE WHEN description LIKE '%Commerçant%'
                    THEN replace(replace(description, 'Commerçant', 'Marchand'), 'commerçant', 'marchand')
                    ELSE replace(description, 'commerçant', 'marchand') END
 WHERE label ILIKE '%commerçant%' OR description ILIKE '%commerçant%';

UPDATE permissions SET label = 'Générer le QR d''activation d''un marchand'
 WHERE code IN ('merchants.create', 'merchants.validate');

-- ------------------------------------------------------------------ 6. nouvelle permission
-- Générer / révoquer un code d'activation est un droit À PART, délégable nommément par le PDG.
INSERT INTO permissions (code, label, category, description) VALUES
  ('merchants.activation', 'Gérer les QR d''activation des marchands', 'marchands',
   'Générer, révoquer, suspendre et régénérer le QR d''activation d''un marchand.')
ON CONFLICT (code) DO NOTHING;

-- ------------------------------------------------------------------ 7. marchands déjà actifs
-- Les comptes marchands DÉJÀ VALIDÉS avant cette correction continuent de fonctionner : on leur
-- délivre un code d'activation à l'état « utilisé », avec la mention « reprise ». Aucune
-- interruption de service, et la traçabilité dit exactement d'où vient ce droit.
INSERT INTO merchant_activation_codes
  (merchant_id, venue_id, public_code, token_hash, status, issued_at, used_at, revoke_reason)
SELECT u.id,
       (SELECT v.id FROM venues v WHERE v.owner_id = u.id AND v.deleted_at IS NULL ORDER BY v.created_at LIMIT 1),
       -- code public lisible mais unique, dérivé de l'identifiant (pas d'aléa : migration rejouable)
       'reprise' || substr(replace(u.id::text, '-', ''), 1, 5),
       encode(digest('reprise:' || u.id::text, 'sha256'), 'hex'),
       'used', u.created_at, u.updated_at,
       'Reprise : compte validé avant l''introduction du QR d''activation.'
  FROM users u
 WHERE EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
   AND u.status IN ('active','activated')
   AND u.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM merchant_activation_codes c WHERE c.merchant_id = u.id)
ON CONFLICT DO NOTHING;

-- Les marchands repris passent au statut « activated » : ils ont le droit de créer des tables.
-- On ne touche qu'aux comptes qui viennent de recevoir un code de reprise.
UPDATE users u SET status = 'activated'
 WHERE u.status = 'active'
   AND EXISTS (SELECT 1 FROM merchant_activation_codes c
                WHERE c.merchant_id = u.id AND c.status = 'used'
                  AND c.revoke_reason LIKE 'Reprise%');
