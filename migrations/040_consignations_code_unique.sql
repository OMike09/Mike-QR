-- Migration 040 : Refonte complète de la Consignation par Code Unique (Produits & Monnaie)

CREATE TABLE IF NOT EXISTS consignments_v2 (
  id TEXT PRIMARY KEY,
  consignment_ref TEXT NOT NULL UNIQUE,
  venue_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('products', 'money')),
  customer_name TEXT NOT NULL,
  customer_whatsapp TEXT NOT NULL,
  -- Champs produits
  product_type TEXT,
  initial_quantity INTEGER,
  remaining_quantity INTEGER,
  unit_label TEXT DEFAULT 'unité',
  product_description TEXT,
  -- Champs monnaie
  initial_amount NUMERIC(14, 2),
  remaining_amount NUMERIC(14, 2),
  currency TEXT DEFAULT 'XOF',
  -- Sécurité du code de retrait (jamais stocké en clair)
  active_code_hash TEXT UNIQUE,
  active_code_hint TEXT,
  observation TEXT,
  conditions_text TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'partial' | 'redeemed' | 'expired' | 'cancelled'
  expires_at TIMESTAMPTZ,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  redeemed_at TIMESTAMPTZ,
  cancelled_by_user_id TEXT,
  cancelled_by_name TEXT,
  cancel_reason TEXT,
  cancelled_at TIMESTAMPTZ,
  legacy_deposit_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consignments_v2_venue ON consignments_v2(venue_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS consignment_code_history (
  id TEXT PRIMARY KEY,
  consignment_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active', -- 'active' | 'used_full' | 'rotated_partial' | 'cancelled'
  issued_by_user_id TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  invalidated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS consignment_withdrawals (
  id TEXT PRIMARY KEY,
  receipt_ref TEXT NOT NULL UNIQUE,
  consignment_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  is_partial BOOLEAN NOT NULL DEFAULT FALSE,
  quantity_withdrawn INTEGER,
  quantity_remaining_after INTEGER,
  amount_withdrawn NUMERIC(14, 2),
  amount_remaining_after NUMERIC(14, 2),
  used_code_hash TEXT NOT NULL,
  new_code_hint TEXT,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consignment_withdrawals_cid ON consignment_withdrawals(consignment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS consignment_attempt_locks (
  scope_key TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
