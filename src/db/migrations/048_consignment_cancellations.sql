CREATE TABLE consignment_cancellations (
 deposit_id uuid PRIMARY KEY REFERENCES consignment_transactions(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER consignment_cancellations_append_only BEFORE UPDATE OR DELETE ON consignment_cancellations FOR EACH ROW EXECUTE FUNCTION refuse_consignment_ledger_mutation();
