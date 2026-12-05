ALTER TABLE consignment_transactions ADD COLUMN items_description text NOT NULL DEFAULT '' CHECK(length(items_description)<=1000);
ALTER TABLE consignment_types ADD COLUMN free_items boolean NOT NULL DEFAULT false CHECK(NOT free_items OR (NOT is_active AND NOT cash_xof AND deposit_xof=0));
CREATE UNIQUE INDEX consignment_one_free_type ON consignment_types(venue_id) WHERE free_items;
