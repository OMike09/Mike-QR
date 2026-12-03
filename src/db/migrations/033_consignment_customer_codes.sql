-- ============================================================================================
-- 033 — CODE CLIENT POUR LES DÉPÔTS CONSIGNÉS
--
-- Chaque dépôt reçoit un code court imprimable/communiquable au client. Les restitutions continuent
-- de référencer le dépôt original et ne reçoivent pas de nouveau code. Les anciens dépôts (s'il y en
-- a) reçoivent un code lors de cette migration.
-- ============================================================================================

ALTER TABLE consignment_transactions ADD COLUMN IF NOT EXISTS public_code varchar(16);

-- Le journal est protégé par 032. La migration de données ci-dessous est une opération contrôlée
-- dans sa transaction versionnée; le déclencheur append-only est immédiatement rétabli.
DROP TRIGGER IF EXISTS consignment_transactions_append_only ON consignment_transactions;
UPDATE consignment_transactions
   SET public_code=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))
 WHERE direction='deposit' AND public_code IS NULL;
CREATE TRIGGER consignment_transactions_append_only
  BEFORE UPDATE OR DELETE ON consignment_transactions
  FOR EACH ROW EXECUTE FUNCTION refuse_consignment_ledger_mutation();

CREATE UNIQUE INDEX IF NOT EXISTS consignment_transactions_public_code_uidx
  ON consignment_transactions (venue_id,public_code) WHERE public_code IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='consignment_transactions_public_code_direction_check'
    AND conrelid='public.consignment_transactions'::regclass) THEN
    ALTER TABLE consignment_transactions
      ADD CONSTRAINT consignment_transactions_public_code_direction_check
      CHECK ((direction='deposit' AND public_code IS NOT NULL)
          OR (direction='return' AND public_code IS NULL));
  END IF;
END $$;
