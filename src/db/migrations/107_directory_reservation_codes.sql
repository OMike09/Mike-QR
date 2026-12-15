ALTER TABLE hotel_directory_preparation ADD COLUMN access_code_required boolean NOT NULL DEFAULT false;
ALTER TABLE venues ADD COLUMN hotel_directory_only boolean NOT NULL DEFAULT false;
CREATE TABLE hotel_directory_access_codes (
 code text PRIMARY KEY CHECK (code ~ '^RES-[A-Z0-9]{6}$'),
 venue_id uuid NOT NULL REFERENCES venues(id),
 recipient_id uuid NOT NULL REFERENCES users(id),
 issuer_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 used_at timestamptz
);
CREATE INDEX hotel_directory_codes_recipient ON hotel_directory_access_codes(recipient_id,created_at DESC);
CREATE INDEX hotel_directory_codes_venue ON hotel_directory_access_codes(venue_id,created_at DESC);
CREATE TABLE hotel_directory_code_attempts (
 ip_hash text NOT NULL,
 window_start timestamptz NOT NULL,
 attempts int NOT NULL,
 PRIMARY KEY(ip_hash,window_start)
);
CREATE TABLE hotel_directory_code_issuers (
 user_id uuid NOT NULL REFERENCES users(id),
 venue_id uuid NOT NULL REFERENCES venues(id),
 PRIMARY KEY(user_id,venue_id)
);
ALTER TABLE venues ADD COLUMN hotel_directory_previous_ordering boolean;
