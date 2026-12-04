-- Migration 038 : Identifiants uniques de commandes à 8 caractères alphanumériques & sécurité comptable

ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_code TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS served_by_user_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS servie_par TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_code_unique
  ON orders(order_code)
  WHERE order_code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_venue_idempotency
  ON orders(venue_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Sécurité comptable : une commande ne peut être encaissée automatiquement qu'une seule fois
ALTER TABLE payments ADD COLUMN IF NOT EXISTS order_code TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS auto_settled BOOLEAN NOT NULL DEFAULT TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_single_auto_settlement
  ON payments(order_id)
  WHERE status = 'confirmed';
