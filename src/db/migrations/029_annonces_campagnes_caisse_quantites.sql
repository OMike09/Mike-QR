-- ============================================================================================
-- 029 — ANNONCES/CAMPAGNES, CAISSE « SERVIE » ET COULEUR DES QUANTITÉS.
--
-- Migration additive et transactionnelle : aucune table ni ligne existante n'est supprimée.
-- Les annonces déjà publiées conservent leur statut et leur audience. Les reçus de caisse
-- existants sont reconstruits uniquement à partir des commandes déjà marquées Servie/Terminée.
-- ============================================================================================

-- ------------------------------------------------------------------ campagnes et formats d'annonces
CREATE TABLE IF NOT EXISTS announcement_campaigns (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  name        libelle NOT NULL,
  description text NOT NULL DEFAULT '',
  status      code_court NOT NULL DEFAULT 'active'
              CHECK (status IN ('active','paused','archived')),
  created_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS announcement_campaigns_status_idx
  ON announcement_campaigns (status, created_at DESC);

ALTER TABLE announcements
  ADD COLUMN IF NOT EXISTS campaign_id identifiant REFERENCES announcement_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS content_format code_court NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS video_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS link_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cta_label libelle NOT NULL DEFAULT '';

ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_audience_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_audience_check
  CHECK (audience IN ('merchants','managers','selected_venues','roles'));
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_status_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_status_check
  CHECK (status IN ('draft','published','paused','archived'));
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_content_format_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_content_format_check
  CHECK (content_format IN ('text','image','video','link'));

CREATE TABLE IF NOT EXISTS announcement_roles (
  announcement_id identifiant NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  role_code       code_court NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  PRIMARY KEY (announcement_id, role_code)
);
CREATE INDEX IF NOT EXISTS announcement_roles_role_idx ON announcement_roles (role_code, announcement_id);
-- L'ancien ciblage est historisé : une modification retire un destinataire sans effacer sa trace.
ALTER TABLE announcement_venues ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE announcement_roles ADD COLUMN IF NOT EXISTS removed_at timestamptz;
CREATE INDEX IF NOT EXISTS announcements_campaign_idx ON announcements (campaign_id, created_at DESC);

-- Lectures anonymes du menu public : l'identifiant visiteur est haché par le serveur.
-- La table est séparée des lectures de comptes existantes : aucune ligne ancienne n'est réécrite.
CREATE TABLE IF NOT EXISTS announcement_guest_reads (
  announcement_id identifiant NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  venue_id        identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  visitor_hash    char(64) NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, venue_id, visitor_hash)
);
CREATE INDEX IF NOT EXISTS announcement_guest_reads_venue_idx
  ON announcement_guest_reads (venue_id, read_at DESC);

-- Les annonces ciblant des comptes voient leur date de début comme date de publication planifiée.
-- Les requêtes de lecture doivent désormais ignorer une annonce future, sans changer son statut.
COMMENT ON COLUMN announcements.published_at IS
  'Date de publication effective ou programmée. Les annonces ne deviennent visibles qu''à cette date.';
COMMENT ON COLUMN announcements.content_format IS
  'Format rendu par les interfaces : text, image, video ou link. Les URLs restent validées côté serveur.';

-- ------------------------------------------------------------------ reçu de caisse idempotent à l'étape « Servie »
CREATE TABLE IF NOT EXISTS cash_receipts (
  order_id    identifiant PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  amount_xof  montant_xof NOT NULL,
  received_by identifiant REFERENCES users(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  source      code_court NOT NULL DEFAULT 'served'
              CHECK (source IN ('served','migration')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cash_receipts_venue_date_idx
  ON cash_receipts (venue_id, received_at DESC);

-- Reprise non destructive : toutes les commandes déjà servies/terminées sont comptées une seule
-- fois, même si leur statut de paiement historique est resté « unpaid ». Les commandes annulées
-- ou refusées ne sont jamais reprises; les dates anciennes sont conservées ou reprises d'updated_at.
INSERT INTO cash_receipts (order_id, venue_id, amount_xof, received_by, received_at, source)
SELECT o.id, o.venue_id, o.total_xof,
       COALESCE(o.payment_confirmed_by, o.served_by),
       COALESCE(o.served_at, o.payment_confirmed_at, o.updated_at, o.created_at),
       'migration'
  FROM orders o
 WHERE o.status IN ('served','completed')
ON CONFLICT (order_id) DO NOTHING;

-- Réglages par défaut sans écrasement des éventuelles valeurs déjà posées.
INSERT INTO platform_settings (key, value, description) VALUES
  ('dashboard.merchant_cash_visible', 'true'::jsonb,
   'Afficher le total encaissé sur le tableau de bord marchand (configuration réservée au PDG).'),
  ('stock.quantity_color', '"#DC2626"'::jsonb,
   'Couleur par défaut des quantités restantes affichées sur le menu public (réservé au PDG).')
ON CONFLICT (key) DO NOTHING;

INSERT INTO platform_setting_guards (key, admin_only)
SELECT key, true FROM platform_settings
 WHERE key IN ('dashboard.merchant_cash_visible','stock.quantity_color')
ON CONFLICT (key) DO NOTHING;
