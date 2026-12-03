-- ============================================================================================
-- 030 — MODULES MÉTIER MANQUANTS : quotas Marchands, maintenance, achats/réserve,
--       attribution de tables, consignation, placements publicitaires et styles PDG.
--
-- Migration additive et transactionnelle : aucune ligne existante n'est supprimée, aucune
-- commande, écriture de stock, annonce, reçu ou historique n'est réécrit. Le rollback applicatif
-- reste possible sans downgrade de schéma; les objets ajoutés restent conservés pour ne perdre
-- aucune donnée. Voir docs/30-MIGRATION-030.md pour sauvegarde et procédure de retour arrière.
-- ============================================================================================

-- ------------------------------------------------------------------ quota distinct des comptes Marchands par établissement
ALTER TABLE venues ADD COLUMN IF NOT EXISTS max_merchants integer DEFAULT 1;
ALTER TABLE venues DROP CONSTRAINT IF EXISTS venues_max_merchants_check;
ALTER TABLE venues ADD CONSTRAINT venues_max_merchants_check
  CHECK (max_merchants IS NULL OR max_merchants BETWEEN 0 AND 500);
COMMENT ON COLUMN venues.max_merchants IS
  'Nombre maximal de comptes Marchand rattachés à cet établissement, propriétaire inclus. NULL = aucune limite.';

CREATE TABLE IF NOT EXISTS venue_merchant_accounts (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  user_id     identifiant NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status      code_court NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  granted_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz,
  UNIQUE (venue_id, user_id),
  CHECK ((status = 'removed') = (removed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS venue_merchant_accounts_user_idx
  ON venue_merchant_accounts (user_id, venue_id) WHERE status <> 'removed';
CREATE INDEX IF NOT EXISTS venue_merchant_accounts_venue_idx
  ON venue_merchant_accounts (venue_id, status, created_at DESC);
CREATE TRIGGER venue_merchant_accounts_updated_at BEFORE UPDATE ON venue_merchant_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------------ maintenance programmable et traçable
CREATE TABLE IF NOT EXISTS maintenance_windows (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  title       libelle NOT NULL,
  message     text NOT NULL,
  status      code_court NOT NULL DEFAULT 'scheduled'
              CHECK (status IN ('scheduled','active','completed','cancelled')),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  created_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS maintenance_windows_active_idx
  ON maintenance_windows (status, starts_at, ends_at);
CREATE TRIGGER maintenance_windows_updated_at BEFORE UPDATE ON maintenance_windows
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS maintenance_targets (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  window_id   identifiant NOT NULL REFERENCES maintenance_windows(id) ON DELETE RESTRICT,
  target_type code_court NOT NULL CHECK (target_type IN ('all','venue','role','function')),
  target_value text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((target_type = 'all' AND target_value = '*') OR (target_type <> 'all' AND length(target_value) > 0)),
  UNIQUE (window_id, target_type, target_value)
);
CREATE INDEX IF NOT EXISTS maintenance_targets_window_idx ON maintenance_targets (window_id, target_type, target_value);

CREATE TABLE IF NOT EXISTS maintenance_exemptions (
  window_id   identifiant NOT NULL REFERENCES maintenance_windows(id) ON DELETE RESTRICT,
  user_id     identifiant NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  reason      text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (window_id, user_id)
);
CREATE INDEX IF NOT EXISTS maintenance_exemptions_user_idx ON maintenance_exemptions (user_id, window_id);

-- ------------------------------------------------------------------ publicités : audiences, placements, limites de fréquence, impressions et clics
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_audience_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_audience_check
  CHECK (audience IN ('merchants','managers','selected_venues','roles','customers'));
ALTER TABLE announcements
  ADD COLUMN IF NOT EXISTS placement code_court NOT NULL DEFAULT 'feed',
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_impressions integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS frequency_hours integer NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS rotation_seconds integer NOT NULL DEFAULT 10;
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_placement_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_placement_check
  CHECK (placement IN ('banner','popup','inline','feed'));
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_ads_frequency_check;
ALTER TABLE announcements ADD CONSTRAINT announcements_ads_frequency_check
  CHECK (priority BETWEEN 0 AND 100 AND max_impressions BETWEEN 1 AND 100
     AND frequency_hours BETWEEN 1 AND 8760 AND rotation_seconds BETWEEN 5 AND 300);

CREATE TABLE IF NOT EXISTS announcement_public_events (
  id              bigserial PRIMARY KEY,
  announcement_id identifiant NOT NULL REFERENCES announcements(id) ON DELETE RESTRICT,
  venue_id        identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  visitor_hash    char(64) NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  event_type      code_court NOT NULL CHECK (event_type IN ('impression','click')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS announcement_public_events_stats_idx
  ON announcement_public_events (announcement_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS announcement_public_events_frequency_idx
  ON announcement_public_events (announcement_id, venue_id, visitor_hash, event_type, created_at DESC);

-- ------------------------------------------------------------------ tableau de bord/caisse : style et visibilité par rôle, sans toucher aux reçus
INSERT INTO platform_settings (key, value, description) VALUES
  ('dashboard.merchant_cash_color', '"#DC2626"'::jsonb, 'Couleur du total encaissé sur le tableau de bord.'),
  ('dashboard.merchant_cash_size', '"medium"'::jsonb, 'Taille du total encaissé : small, medium ou large.'),
  ('dashboard.merchant_cash_style', '"bold"'::jsonb, 'Style du total encaissé : normal, bold ou italic.'),
  ('dashboard.merchant_cash_roles', '["merchant","venue_manager"]'::jsonb, 'Rôles autorisés à voir le total encaissé.'),
  ('stock.quantity_size', '"medium"'::jsonb, 'Taille globale des quantités restantes affichées sur le menu.'),
  ('stock.quantity_style', '"bold"'::jsonb, 'Style global des quantités restantes : normal, bold ou italic.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO platform_setting_guards (key, admin_only)
SELECT key, true FROM platform_settings WHERE key IN (
  'dashboard.merchant_cash_color','dashboard.merchant_cash_size','dashboard.merchant_cash_style',
  'dashboard.merchant_cash_roles','stock.quantity_size','stock.quantity_style')
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------ historique des attributions table ↔ serveur
CREATE TABLE IF NOT EXISTS table_assignments (
  id                 identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id           identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  service_point_id   identifiant NOT NULL REFERENCES service_points(id) ON DELETE RESTRICT,
  user_id            identifiant NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_by        identifiant REFERENCES users(id) ON DELETE SET NULL,
  started_at         timestamptz NOT NULL DEFAULT now(),
  ended_at           timestamptz,
  note               text NOT NULL DEFAULT '',
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS table_assignments_one_active_per_table
  ON table_assignments (service_point_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS table_assignments_venue_history_idx
  ON table_assignments (venue_id, started_at DESC);
CREATE INDEX IF NOT EXISTS table_assignments_user_active_idx
  ON table_assignments (user_id, venue_id) WHERE ended_at IS NULL;

-- ------------------------------------------------------------------ fournisseurs, bons d'achat, réserve distincte et transferts vers le stock de vente
CREATE TABLE IF NOT EXISTS venue_suppliers (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  name        libelle NOT NULL,
  contact     libelle NOT NULL DEFAULT '',
  phone       telephone NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  notes       text NOT NULL DEFAULT '',
  status      code_court NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS venue_suppliers_name_unique
  ON venue_suppliers (venue_id, lower(name)) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS venue_suppliers_venue_idx ON venue_suppliers (venue_id, status, name);
CREATE TRIGGER venue_suppliers_updated_at BEFORE UPDATE ON venue_suppliers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS reserve_stock (
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  product_id  identifiant NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity    integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (venue_id, product_id)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id           identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id     identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  supplier_id  identifiant NOT NULL REFERENCES venue_suppliers(id) ON DELETE RESTRICT,
  status       code_court NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','ordered','partial','received','cancelled')),
  reference    libelle NOT NULL,
  notes        text NOT NULL DEFAULT '',
  created_by   identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  ordered_at   timestamptz,
  received_at  timestamptz,
  UNIQUE (venue_id, reference)
);
CREATE INDEX IF NOT EXISTS purchase_orders_venue_date_idx ON purchase_orders (venue_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id                identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id identifiant NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  product_id        identifiant NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity_ordered  integer NOT NULL CHECK (quantity_ordered > 0),
  quantity_received integer NOT NULL DEFAULT 0 CHECK (quantity_received >= 0 AND quantity_received <= quantity_ordered),
  unit_cost_xof     montant_xof NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (purchase_order_id, product_id)
);

CREATE TABLE IF NOT EXISTS reserve_movements (
  id                bigserial PRIMARY KEY,
  venue_id          identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  product_id        identifiant NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  purchase_order_id identifiant REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  delta             integer NOT NULL CHECK (delta <> 0),
  reason            code_court NOT NULL CHECK (reason IN ('purchase','transfer_to_sales','adjustment')),
  quantity_before   integer NOT NULL CHECK (quantity_before >= 0),
  quantity_after    integer NOT NULL CHECK (quantity_after >= 0),
  motif             text NOT NULL DEFAULT '',
  actor_id          identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (quantity_after = quantity_before + delta)
);
CREATE INDEX IF NOT EXISTS reserve_movements_venue_history_idx
  ON reserve_movements (venue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reserve_movements_product_history_idx
  ON reserve_movements (product_id, created_at DESC);

-- ------------------------------------------------------------------ consignation : catalogue et journal append-only des dépôts/restitutions
CREATE TABLE IF NOT EXISTS consignment_types (
  id             identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id       identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  name           libelle NOT NULL,
  unit_label     libelle NOT NULL DEFAULT 'unité',
  deposit_xof    montant_xof NOT NULL DEFAULT 0,
  is_active      boolean NOT NULL DEFAULT true,
  created_by     identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS consignment_types_name_unique
  ON consignment_types (venue_id, lower(name)) WHERE is_active;
CREATE INDEX IF NOT EXISTS consignment_types_venue_idx ON consignment_types (venue_id, is_active, name);
CREATE TRIGGER consignment_types_updated_at BEFORE UPDATE ON consignment_types
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS consignment_transactions (
  id                  identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id            identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  type_id             identifiant NOT NULL REFERENCES consignment_types(id) ON DELETE RESTRICT,
  direction           code_court NOT NULL CHECK (direction IN ('deposit','return')),
  source_deposit_id   identifiant REFERENCES consignment_transactions(id) ON DELETE RESTRICT,
  quantity            integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  unit_deposit_xof    montant_xof NOT NULL,
  total_xof           montant_xof NOT NULL,
  party_name          libelle NOT NULL,
  party_phone         telephone NOT NULL DEFAULT '',
  idempotency_key     varchar(100) NOT NULL DEFAULT '',
  note                text NOT NULL DEFAULT '',
  actor_id            identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (total_xof = quantity::bigint * unit_deposit_xof),
  CHECK ((direction = 'deposit' AND source_deposit_id IS NULL)
      OR (direction = 'return' AND source_deposit_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS consignment_transactions_idempotency_idx
  ON consignment_transactions (venue_id, idempotency_key) WHERE idempotency_key <> '';
CREATE INDEX IF NOT EXISTS consignment_transactions_venue_history_idx
  ON consignment_transactions (venue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS consignment_transactions_source_idx
  ON consignment_transactions (source_deposit_id, created_at);

-- ------------------------------------------------------------------ permissions additive
INSERT INTO permissions (code, label, category, description) VALUES
  ('tables.assign', 'Attribuer les tables aux serveurs', 'tables', 'Attribuer une table à un serveur et consulter l’historique.'),
  ('stock.purchase', 'Gérer les achats et fournisseurs', 'catalogue', 'Créer des fournisseurs et bons d’achat, recevoir les livraisons en stock de réserve.'),
  ('stock.transfer', 'Transférer la réserve vers la vente', 'catalogue', 'Transférer les quantités de réserve vers le stock disponible à la vente.'),
  ('consignment.view', 'Consulter les consignations', 'consignation', 'Voir les dépôts, restitutions et soldes de consignation.'),
  ('consignment.create', 'Enregistrer dépôts et restitutions', 'consignation', 'Enregistrer des articles consignés et leur restitution.'),
  ('consignment.manage', 'Configurer la consignation', 'consignation', 'Gérer les types de consigne et leur montant.'),
  ('maintenance.manage', 'Gérer la maintenance', 'plateforme', 'Programmer, cibler et suivre les maintenances de la plateforme.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT r.role_code, p.code
  FROM (VALUES
    ('merchant','tables.assign'),('venue_manager','tables.assign'),
    ('merchant','stock.purchase'),('venue_manager','stock.purchase'),
    ('merchant','stock.transfer'),('venue_manager','stock.transfer'),
    ('merchant','consignment.view'),('venue_manager','consignment.view'),('waiter','consignment.view'),('waitress','consignment.view'),
    ('merchant','consignment.create'),('venue_manager','consignment.create'),('waiter','consignment.create'),('waitress','consignment.create'),
    ('merchant','consignment.manage'),('venue_manager','consignment.manage')
  ) AS r(role_code, permission_code)
  JOIN permissions p ON p.code = r.permission_code
ON CONFLICT DO NOTHING;
