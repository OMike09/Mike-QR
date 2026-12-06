CREATE TABLE qr_gallery_blobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), fingerprint text UNIQUE NOT NULL, image bytea NOT NULL,
 published_at timestamptz, CHECK(octet_length(image) BETWEEN 1 AND 1048576)
);
CREATE TABLE qr_gallery_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid REFERENCES venues(id), actor_id uuid NOT NULL REFERENCES users(id),
 name text NOT NULL, category text NOT NULL, blob_id uuid REFERENCES qr_gallery_blobs(id),
 state text NOT NULL CHECK(state IN ('pending','published','refused','withdrawn')),
 reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz,
 CHECK(state<>'published' OR blob_id IS NOT NULL)
);
CREATE INDEX qr_gallery_entry_state ON qr_gallery_entries(state,created_at DESC);
