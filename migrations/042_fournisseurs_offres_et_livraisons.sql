-- Migration 042 : Rôle Fournisseur, Espace Fournisseur, Mon Fournisseur, Offres d'Approvisionnement & Livraisons

CREATE TABLE IF NOT EXISTS supplier_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  address TEXT,
  city TEXT,
  product_categories JSONB NOT NULL DEFAULT '["Boissons"]'::jsonb,
  commercial_info TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- 'pending' | 'active' | 'suspended'
  status_reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supplier_profiles_status ON supplier_profiles(status);

CREATE TABLE IF NOT EXISTS supplier_venue_links (
  supplier_id TEXT NOT NULL,
  venue_id TEXT NOT NULL,
  share_remaining_stock BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  linked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (supplier_id, venue_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_venue_venue ON supplier_venue_links(venue_id);

CREATE TABLE IF NOT EXISTS supply_tenders (
  id TEXT PRIMARY KEY,
  tender_ref TEXT NOT NULL UNIQUE,
  venue_id TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  title TEXT NOT NULL,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  quality_specs TEXT,
  desired_price_xof INTEGER,
  delivery_location TEXT NOT NULL,
  desired_delivery_date DATE,
  response_deadline DATE,
  special_conditions TEXT,
  visibility TEXT NOT NULL DEFAULT 'public', -- 'public' | 'linked_suppliers'
  status TEXT NOT NULL DEFAULT 'draft',
  -- 'draft' | 'published' | 'responses_received' | 'awarded' | 'in_delivery' | 'delivered' | 'closed' | 'cancelled'
  selected_bid_id TEXT,
  selected_supplier_id TEXT,
  created_by_user_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supply_tenders_venue ON supply_tenders(venue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_supply_tenders_status ON supply_tenders(status);

CREATE TABLE IF NOT EXISTS supply_tender_bids (
  id TEXT PRIMARY KEY,
  tender_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  supplier_company_name TEXT NOT NULL,
  response_type TEXT NOT NULL DEFAULT 'accept', -- 'accept' | 'counter_offer'
  proposed_items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  proposed_total_xof INTEGER NOT NULL CHECK (proposed_total_xof >= 0),
  delivery_lead_time TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'submitted', -- 'submitted' | 'accepted' | 'rejected'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tender_id, supplier_id)
);

CREATE INDEX IF NOT EXISTS idx_supply_bids_tender ON supply_tender_bids(tender_id);
CREATE INDEX IF NOT EXISTS idx_supply_bids_supplier ON supply_tender_bids(supplier_id);

CREATE TABLE IF NOT EXISTS supply_deliveries (
  id TEXT PRIMARY KEY,
  delivery_ref TEXT NOT NULL UNIQUE,
  venue_id TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  supplier_company_name TEXT NOT NULL,
  tender_id TEXT,
  bid_id TEXT,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- chaque ligne : { product_id, product_name, category_kind: 'boissons'|'casiers'|'autre', quantity, unit_label, unit_price_xof }
  total_amount_xof INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_delivery', -- 'in_delivery' | 'delivered' | 'cancelled'
  delivery_note_url TEXT,
  invoice_url TEXT,
  notes TEXT,
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  confirmed_by_user_id TEXT,
  confirmed_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supply_deliveries_venue ON supply_deliveries(venue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_supply_deliveries_supplier ON supply_deliveries(supplier_id, created_at DESC);
