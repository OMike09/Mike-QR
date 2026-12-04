-- Migration 041 : Refonte complète « Stocks et Dépenses » (Achats → Réserve → Transfert Vente → Ventes → Dépenses liées)

ALTER TABLE products ADD COLUMN IF NOT EXISTS reserve_quantity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_label TEXT NOT NULL DEFAULT 'bouteille';
ALTER TABLE products ADD COLUMN IF NOT EXISTS sold_quantity_total INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS stock_purchases (
  id TEXT PRIMARY KEY,
  purchase_ref TEXT NOT NULL UNIQUE,
  venue_id TEXT NOT NULL,
  supplier_id TEXT,
  supplier_name TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  merchandise_kind TEXT NOT NULL DEFAULT 'boissons', -- boissons | bouteilles | casiers | packs | articles_divers | emballages | autre
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_label TEXT NOT NULL DEFAULT 'bouteille',
  unit_price_xof INTEGER NOT NULL CHECK (unit_price_xof >= 0),
  total_amount_xof INTEGER NOT NULL CHECK (total_amount_xof >= 0),
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT,
  receipt_data_url TEXT,
  receipt_file_name TEXT,
  note TEXT,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_purchases_venue ON stock_purchases(venue_id, purchase_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_ledger_v2 (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  movement_type TEXT NOT NULL,
  -- 'purchase_to_reserve' | 'delivery_to_reserve' | 'transfer_reserve_to_sales' | 'sale_served'
  -- | 'sale_cancelled_restore' | 'physical_inventory_reserve' | 'physical_inventory_sales' | 'justified_adjustment'
  delta_reserve INTEGER NOT NULL DEFAULT 0,
  reserve_before INTEGER NOT NULL DEFAULT 0,
  reserve_after INTEGER NOT NULL DEFAULT 0,
  delta_sales INTEGER NOT NULL DEFAULT 0,
  sales_before INTEGER NOT NULL DEFAULT 0,
  sales_after INTEGER NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT,
  actor_user_id TEXT,
  actor_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_ledger_v2_venue_prod ON stock_ledger_v2(venue_id, product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS venue_expenses (
  id TEXT PRIMARY KEY,
  expense_ref TEXT NOT NULL UNIQUE,
  venue_id TEXT NOT NULL,
  category TEXT NOT NULL,
  -- 'achat_boissons' | 'achat_marchandises' | 'achat_emballages' | 'transport' | 'fournitures' | 'autres'
  custom_category_label TEXT,
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  motif TEXT NOT NULL,
  beneficiary_or_supplier TEXT NOT NULL,
  supplier_id TEXT,
  linked_purchase_id TEXT UNIQUE,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT,
  receipt_data_url TEXT,
  receipt_file_name TEXT,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_venue_expenses_venue_date ON venue_expenses(venue_id, expense_date DESC, category);
