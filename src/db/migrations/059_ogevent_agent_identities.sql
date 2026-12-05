CREATE TABLE og_agent_identities (
 user_id uuid PRIMARY KEY REFERENCES users(id), owner_id uuid NOT NULL REFERENCES users(id),
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE, disabled_at timestamptz
);
CREATE INDEX og_agent_identities_owner ON og_agent_identities(owner_id);
