-- ============================================================================================
-- 010 — TABLES ET QR CODES (phase 4).
-- Aucun remodelage : trois ajouts ciblés.
--   1. `table_occupations.order_id` : savoir quelle commande a ouvert la table.
--   2. QR d'une table : `version`, `rotated_at`, `rotated_by` — une régénération laisse une trace
--      et l'ancien code devient inutilisable (l'ancienne ligne est désactivée, jamais supprimée).
--   3. scans : on distingue le SCAN BRUT (chaque ouverture d'un QR, rechargements compris) de la
--      SESSION UNIQUE (premier scan d'un même visiteur). `is_repeat` existait déjà ; on ajoute
--      `scan_kind` pour rendre la lecture explicite et indexable.
-- ============================================================================================

ALTER TABLE table_occupations
  ADD COLUMN IF NOT EXISTS order_id identifiant REFERENCES orders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS table_occupations_order_idx ON table_occupations (order_id);

ALTER TABLE qr_codes
  ADD COLUMN IF NOT EXISTS version    integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS rotated_at timestamptz,
  ADD COLUMN IF NOT EXISTS rotated_by identifiant REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE qr_scans
  ADD COLUMN IF NOT EXISTS scan_kind code_court NOT NULL DEFAULT 'unique'
  CHECK (scan_kind IN ('unique','repeat'));

CREATE INDEX IF NOT EXISTS qr_scans_code_idx ON qr_scans (qr_code_id, scanned_at DESC);
CREATE INDEX IF NOT EXISTS qr_scans_bruts_idx ON qr_scans (venue_id, scanned_at DESC);

COMMENT ON COLUMN qr_codes.public_code IS
  'Code public opaque (10 caractères sans ambiguïté). Ni le numéro de table ni l''UUID n''y figurent.';
COMMENT ON COLUMN qr_scans.scan_kind IS
  'unique = première visite de ce visiteur pour ce QR ; repeat = rechargement (compté à part).';
