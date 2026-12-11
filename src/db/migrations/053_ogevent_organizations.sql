CREATE TABLE og_organizations (
 owner_id uuid PRIMARY KEY REFERENCES users(id), name text NOT NULL CHECK(length(name) BETWEEN 2 AND 160),
 manager text NOT NULL CHECK(length(manager) BETWEEN 2 AND 120), phone text NOT NULL, location text NOT NULL,
 activity text NOT NULL, logo text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved')),
 created_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, approved_by uuid REFERENCES users(id)
);
