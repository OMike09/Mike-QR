ALTER TABLE users ADD COLUMN concurrent_session_limit integer NOT NULL DEFAULT 1 CHECK (concurrent_session_limit BETWEEN 1 AND 100);
