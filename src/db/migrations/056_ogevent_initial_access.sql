CREATE TABLE og_initial_access (
 user_id uuid PRIMARY KEY REFERENCES users(id), code_hash text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL, used_at timestamptz, failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 3)
);
CREATE TABLE og_initial_ip_attempts (
 ip_hash text NOT NULL, window_start timestamptz NOT NULL, attempts integer NOT NULL,
 PRIMARY KEY(ip_hash,window_start)
);
