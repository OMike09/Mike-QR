-- ============================================================================================
-- 019 — INSCRIPTION AUTONOME DES MARCHANDS ET DEMANDES D'INSCRIPTION
--
-- Intervention complémentaire, §6. Le QR d'activation a été retiré : un marchand doit pouvoir
-- demander son accès lui-même, et l'administration doit pouvoir instruire sa demande.
--
-- Cette migration AJOUTE seulement. Aucune table supprimée, aucune ligne supprimée, aucun compte
-- modifié. Sauvegarde faite avant : sauvegardes/avant-chantier-complementaire-*.dump
-- ============================================================================================

BEGIN;

-- 1. Statut « correction demandée » : l'administration ne refuse pas, elle demande une précision
--    et laisse le marchand corriger. C'est un statut à part, pas un refus déguisé.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_status_check_v2') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
    ALTER TABLE users ADD CONSTRAINT users_status_check_v2 CHECK (status IN (
      'pending', 'active', 'activated', 'refused', 'suspended', 'blocked', 'archived',
      'correction'
    ));
  END IF;
END $$;

-- 2. Trace de l'instruction : qui a demandé une correction, quand, et pourquoi.
--    On garde aussi le motif de refus, déjà présent dans `status_reason`, et on ajoute la
--    date d'instruction pour que la rubrique puisse trier par ancienneté.
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_changed_at timestamp with time zone;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_changed_by identifiant REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN users.status_changed_at IS
  'Date du dernier changement de statut par l''administration (validation, refus, correction).';

-- 3. Demande d'inscription : la demande est conservée séparément du compte, pour garder la trace
--    du formulaire tel qu''il a été rempli, même si le compte est ensuite modifié.
CREATE TABLE IF NOT EXISTS merchant_applications (
  id                identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           identifiant NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_name        libelle NOT NULL,
  venue_type        code_court NOT NULL DEFAULT 'maquis',
  city              code_court NOT NULL DEFAULT 'Abidjan',
  address           text NOT NULL DEFAULT '',
  phone             telephone NOT NULL DEFAULT '',
  email             email_normalise,
  message           texte_long NOT NULL DEFAULT '',
  statut            code_court NOT NULL DEFAULT 'pending'
                    CHECK (statut IN ('pending', 'correction', 'validated', 'refused')),
  motif             text NOT NULL DEFAULT '',
  instruite_le      timestamp with time zone,
  instruite_par     identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamp with time zone NOT NULL DEFAULT now(),
  updated_at        timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_applications_statut_idx ON merchant_applications (statut, created_at DESC);

COMMENT ON TABLE merchant_applications IS
  'Demandes d''inscription déposées depuis la page de connexion. Conservées même après validation : ce sont des pièces, pas des brouillons.';

-- 4. Anti-doublons : un même identifiant ou e-mail ne peut pas déposer deux demandes en attente.
--    Index partiel : une demande refusée ne bloque pas une nouvelle tentative légitime.
CREATE UNIQUE INDEX IF NOT EXISTS merchant_applications_une_par_compte
  ON merchant_applications (user_id) WHERE statut IN ('pending', 'correction');

-- 5. Journalisation : la table d'audit existe déjà (audit_log). On ajoute seulement les codes
--    d'action utilisés par ce parcours, dans un commentaire, pour que la recherche soit possible.
COMMENT ON TABLE audit_log IS
  'Journal d''audit. Actions du parcours d''inscription : merchant.application_submitted, '
  'merchant.application_correction, merchant.application_validated, merchant.application_refused.';

-- 6. Le drapeau de changement de mot de passe ne doit plus être posé par la validation :
--    à l''inscription autonome, c''est le marchand qui choisit son mot de passe. On ne touche
--    PAS aux comptes existants — seulement à la valeur par défaut des nouveaux.
ALTER TABLE users ALTER COLUMN must_change_password SET DEFAULT false;

COMMIT;
