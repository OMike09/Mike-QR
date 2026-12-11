CREATE TABLE manager_password_resets (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 code_hash text NOT NULL,
 fingerprint text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL,
 used_at timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 blocked_until timestamptz
);
