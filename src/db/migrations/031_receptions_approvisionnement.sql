-- ============================================================================================
-- 031 — réceptions d'achats idempotentes.
--
-- Une réception est une pièce append-only qui permet de rejouer sans double comptage une demande
-- dont la réponse réseau s'est perdue. Chaque ligne est liée à une ligne du bon, et chaque entrée
-- en réserve porte l'identifiant de cette réception. Aucun stock de vente existant n'est réécrit.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id                identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id          identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  purchase_order_id identifiant NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
  idempotency_key   varchar(100) NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 100),
  received_by       identifiant REFERENCES users(id) ON DELETE SET NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS purchase_receipts_order_history_idx
  ON purchase_receipts (purchase_order_id, received_at DESC);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  receipt_id          identifiant NOT NULL REFERENCES purchase_receipts(id) ON DELETE RESTRICT,
  purchase_order_item_id identifiant NOT NULL REFERENCES purchase_order_items(id) ON DELETE RESTRICT,
  product_id          identifiant NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity            integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  unit_cost_xof       montant_xof NOT NULL,
  PRIMARY KEY (receipt_id, purchase_order_item_id)
);
CREATE INDEX IF NOT EXISTS purchase_receipt_items_product_idx
  ON purchase_receipt_items (product_id, receipt_id);

ALTER TABLE reserve_movements
  ADD COLUMN IF NOT EXISTS purchase_receipt_id identifiant
  REFERENCES purchase_receipts(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS reserve_movements_receipt_idx
  ON reserve_movements (purchase_receipt_id) WHERE purchase_receipt_id IS NOT NULL;
