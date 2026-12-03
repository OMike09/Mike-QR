-- ============================================================================================
-- 032 — INTÉGRITÉ DU JOURNAL DE CONSIGNATION
--
-- La migration 030 a créé un journal append-only et des restitutions rattachées à un dépôt.
-- Ces protections sont désormais imposées aussi par PostgreSQL : une restitution ne peut viser
-- qu'un dépôt du même établissement et du même type, ne peut dépasser son solde, et les écritures
-- historiques ne peuvent être ni modifiées ni supprimées. Toute correction passe par une nouvelle
-- écriture compensatrice.
-- ============================================================================================

-- Clés composites nécessaires pour que la base elle-même vérifie le périmètre établissement/type.
CREATE UNIQUE INDEX IF NOT EXISTS consignment_types_venue_id_scope_uidx
  ON consignment_types (venue_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS consignment_transactions_venue_id_type_scope_uidx
  ON consignment_transactions (venue_id, id, type_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='consignment_transactions_type_scope_fk'
    AND conrelid='public.consignment_transactions'::regclass) THEN
    ALTER TABLE consignment_transactions
      ADD CONSTRAINT consignment_transactions_type_scope_fk
      FOREIGN KEY (venue_id, type_id) REFERENCES consignment_types (venue_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='consignment_transactions_source_scope_fk'
    AND conrelid='public.consignment_transactions'::regclass) THEN
    ALTER TABLE consignment_transactions
      ADD CONSTRAINT consignment_transactions_source_scope_fk
      FOREIGN KEY (venue_id, source_deposit_id, type_id)
      REFERENCES consignment_transactions (venue_id, id, type_id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION validate_consignment_return()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_row consignment_transactions%ROWTYPE;
  already_returned integer;
BEGIN
  IF NEW.direction <> 'return' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO source_row
    FROM consignment_transactions
   WHERE venue_id=NEW.venue_id AND id=NEW.source_deposit_id
   FOR UPDATE;
  IF NOT FOUND OR source_row.direction <> 'deposit' THEN
    RAISE EXCEPTION 'Une restitution doit être rattachée à un dépôt du même établissement.'
      USING ERRCODE='23514', CONSTRAINT='consignment_return_source_check';
  END IF;
  IF source_row.type_id <> NEW.type_id THEN
    RAISE EXCEPTION 'Le type de la restitution doit correspondre au dépôt d’origine.'
      USING ERRCODE='23514', CONSTRAINT='consignment_return_type_check';
  END IF;

  SELECT COALESCE(sum(quantity),0)::int INTO already_returned
    FROM consignment_transactions
   WHERE venue_id=NEW.venue_id AND source_deposit_id=NEW.source_deposit_id AND direction='return';
  IF already_returned + NEW.quantity > source_row.quantity THEN
    RAISE EXCEPTION 'La restitution dépasse la quantité encore due.'
      USING ERRCODE='23514', CONSTRAINT='consignment_return_balance_check';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION refuse_consignment_ledger_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Le journal de consignation est append-only; ajoutez une écriture compensatrice.'
    USING ERRCODE='55000', CONSTRAINT='consignment_ledger_append_only';
END $$;

DROP TRIGGER IF EXISTS consignment_transactions_validate_return ON consignment_transactions;
CREATE TRIGGER consignment_transactions_validate_return
  BEFORE INSERT ON consignment_transactions
  FOR EACH ROW EXECUTE FUNCTION validate_consignment_return();

DROP TRIGGER IF EXISTS consignment_transactions_append_only ON consignment_transactions;
CREATE TRIGGER consignment_transactions_append_only
  BEFORE UPDATE OR DELETE ON consignment_transactions
  FOR EACH ROW EXECUTE FUNCTION refuse_consignment_ledger_mutation();

DROP TRIGGER IF EXISTS consignment_transactions_no_truncate ON consignment_transactions;
CREATE TRIGGER consignment_transactions_no_truncate
  BEFORE TRUNCATE ON consignment_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_consignment_ledger_mutation();
