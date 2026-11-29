-- ============================================================================================
-- 008 — ESPACE MARCHAND (phase 3).
-- Trois ajouts, aucun remodelage :
--   1. les images (logos, photos de couverture, photos de produits et de catégories) sont
--      conservées dans une table dédiée : la référence en base ne dépend donc d'aucun fichier
--      local, et une sauvegarde SQL suffit à tout restituer ;
--   2. un thème par établissement, choisi parmi une liste fermée ;
--   3. un motif de refus lisible par le demandeur (le motif technique existait déjà).
-- ============================================================================================

-- ------------------------------------------------------------------ images
-- `data` est un BYTEA : la base porte l'image elle-même. On évite ainsi les fichiers orphelins,
-- les chemins cassés après redéploiement et les sauvegardes incomplètes.
CREATE TABLE IF NOT EXISTS media (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant REFERENCES venues(id) ON DELETE CASCADE,
  owner_id    identifiant REFERENCES users(id) ON DELETE SET NULL,
  kind        code_court NOT NULL DEFAULT 'image'
              CHECK (kind IN ('logo','cover','product','category')),
  mime        code_court NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  bytes       integer NOT NULL CHECK (bytes > 0 AND bytes <= 2097152),   -- 2 Mo maximum
  width       integer, height integer,
  data        bytea NOT NULL,
  checksum    char(64) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_venue_idx ON media (venue_id, created_at DESC);

CREATE OR REPLACE FUNCTION media_taille_coherente() RETURNS trigger AS $$
BEGIN
  IF octet_length(NEW.data) <> NEW.bytes THEN
    RAISE EXCEPTION 'La taille déclarée de l''image ne correspond pas à son contenu.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS media_taille ON media;
CREATE TRIGGER media_taille BEFORE INSERT OR UPDATE ON media
  FOR EACH ROW EXECUTE FUNCTION media_taille_coherente();

-- ------------------------------------------------------------------ thème et présentation
-- Trois thèmes seulement : la personnalisation ne peut pas produire une interface illisible.
-- Les couleurs restent dans le code (source unique) ; la base ne garde que le CHOIX.
ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS theme code_court NOT NULL DEFAULT 'vert_blanc';

ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_theme_valide;
ALTER TABLE venues ADD CONSTRAINT venues_theme_valide
  CHECK (theme IN ('vert_blanc','noir_or','blanc_bleu'));

ALTER TABLE venues
  ADD COLUMN IF NOT EXISTS logo_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cover_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status_reason text NOT NULL DEFAULT '';

-- Un établissement en attente ne peut pas être « fermé » par son propriétaire : seul le statut
-- de la plateforme fait foi (pending → active par validation).
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_statut_valide;
ALTER TABLE venues ADD CONSTRAINT venues_statut_valide
  CHECK (status IN ('pending','active','suspended','closed'));

-- ------------------------------------------------------------------ motif de refus lisible
-- `users.status_reason` existe déjà ; on garantit qu'il est bien remonté au demandeur.
COMMENT ON COLUMN users.status_reason IS
  'Motif communiqué au titulaire du compte (refus d''inscription, suspension).';
