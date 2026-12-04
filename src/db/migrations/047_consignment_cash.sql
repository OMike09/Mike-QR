ALTER TABLE consignment_types ADD COLUMN cash_xof boolean NOT NULL DEFAULT false;
ALTER TABLE consignment_types ADD CONSTRAINT consignment_cash_type_valid CHECK (NOT cash_xof OR (deposit_xof=1 AND NOT is_active AND unit_label='FCFA'));
CREATE UNIQUE INDEX consignment_cash_type_per_venue ON consignment_types(venue_id) WHERE cash_xof;
ALTER TABLE consignment_transactions DROP CONSTRAINT consignment_transactions_quantity_check;
ALTER TABLE consignment_transactions ADD CONSTRAINT consignment_quantity_bounds CHECK (quantity BETWEEN 1 AND 1000000000);
CREATE FUNCTION validate_consignment_quantity_kind() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cash boolean;
BEGIN
 SELECT cash_xof INTO cash FROM consignment_types WHERE id=NEW.type_id AND venue_id=NEW.venue_id;
 IF NOT FOUND OR (cash AND NEW.unit_deposit_xof<>1) OR (NOT cash AND NEW.quantity>10000) THEN
   RAISE EXCEPTION 'Montant ou quantité incompatible avec le type de consignation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER consignment_validate_amount BEFORE INSERT ON consignment_transactions FOR EACH ROW EXECUTE FUNCTION validate_consignment_quantity_kind();
