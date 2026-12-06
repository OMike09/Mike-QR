ALTER TABLE purchase_order_items ADD COLUMN pack_size integer NOT NULL DEFAULT 1 CHECK(pack_size BETWEEN 1 AND 10000), ADD COLUMN pack_label text NOT NULL DEFAULT 'unité' CHECK(length(pack_label) BETWEEN 1 AND 40);
ALTER TABLE venue_expenses ADD COLUMN expense_kind text NOT NULL DEFAULT 'operating' CHECK(expense_kind IN ('operating','exceptional'));
