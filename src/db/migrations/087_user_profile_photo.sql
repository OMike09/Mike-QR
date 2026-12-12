CREATE TABLE user_profile_photos (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 256000),
 updated_at timestamptz NOT NULL DEFAULT now()
);
