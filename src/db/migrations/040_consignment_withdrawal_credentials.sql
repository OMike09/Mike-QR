CREATE TABLE consignment_withdrawal_credentials (
 deposit_id uuid PRIMARY KEY REFERENCES consignment_transactions(id),
 code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
