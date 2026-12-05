CREATE TABLE og_agent_limits (
 owner_id uuid PRIMARY KEY REFERENCES users(id),
 agent_limit integer NOT NULL CHECK (agent_limit BETWEEN 0 AND 10000),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES users(id)
);
CREATE INDEX og_agents_quota_active ON og_agents(event_id,user_id,expires_at) WHERE revoked_at IS NULL;
