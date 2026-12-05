CREATE TABLE og_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES users(id), sender_id uuid NOT NULL REFERENCES users(id),
 from_admin boolean NOT NULL, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 3000),
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp(), read_at timestamptz
);
CREATE INDEX og_messages_thread ON og_messages(owner_id,id DESC);
CREATE INDEX og_messages_unread ON og_messages(owner_id,from_admin) WHERE read_at IS NULL;
