CREATE TABLE internal_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id),
 sender_id uuid NOT NULL REFERENCES users(id), recipient_id uuid NOT NULL REFERENCES users(id),
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000), client_key uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 CHECK(sender_id <> recipient_id), UNIQUE(sender_id,client_key)
);
CREATE INDEX internal_messages_inbox ON internal_messages(recipient_id,created_at DESC,id DESC);
CREATE INDEX internal_messages_outbox ON internal_messages(sender_id,created_at DESC,id DESC);
