INSERT INTO roles(code,label,scope,description) VALUES
 ('ogevent','OgEvent','platform','Organisateur d’événements'),
 ('ogevent_agent','Agent OgEvent','platform','Agent affecté à un événement');
CREATE TABLE og_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id),
 name text NOT NULL CHECK(length(name) BETWEEN 2 AND 160), kind text NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at), location text NOT NULL,
 planned_guests integer NOT NULL CHECK(planned_guests>=0), planned_meals integer NOT NULL CHECK(planned_meals>=0), planned_drinks integer NOT NULL CHECK(planned_drinks>=0),
 access_mode text NOT NULL CHECK(access_mode IN ('single','reentry','no_reentry')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX og_events_owner ON og_events(owner_id);
CREATE TABLE og_agents (
 event_id uuid NOT NULL REFERENCES og_events(id), user_id uuid NOT NULL REFERENCES users(id),
 posts text[] NOT NULL CHECK(cardinality(posts)>0 AND posts <@ ARRAY['entry','exit','meal','drink']),
 expires_at timestamptz, revoked_at timestamptz, PRIMARY KEY(event_id,user_id)
);
CREATE INDEX og_agents_user ON og_agents(user_id);
CREATE TABLE og_participants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid NOT NULL REFERENCES og_events(id),
 reference bigint GENERATED ALWAYS AS IDENTITY, name text NOT NULL DEFAULT '', inside boolean NOT NULL DEFAULT false,
 entries integer NOT NULL DEFAULT 0 CHECK(entries>=0), exits integer NOT NULL DEFAULT 0 CHECK(exits>=0),
 CHECK(entries-exits=CASE WHEN inside THEN 1 ELSE 0 END), UNIQUE(event_id,id), UNIQUE(event_id,reference)
);
CREATE TABLE og_credentials (
 hash bytea PRIMARY KEY CHECK(octet_length(hash)=32), event_id uuid NOT NULL, participant_id uuid NOT NULL,
 encrypted_token bytea NOT NULL, revoked_at timestamptz,
 FOREIGN KEY(event_id,participant_id) REFERENCES og_participants(event_id,id)
);
CREATE UNIQUE INDEX og_one_active_qr ON og_credentials(event_id,participant_id) WHERE revoked_at IS NULL;
CREATE TABLE og_services (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid NOT NULL REFERENCES og_events(id),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100), kind text NOT NULL CHECK(kind IN ('meal','drink')),
 UNIQUE(event_id,id), UNIQUE(event_id,label)
);
CREATE TABLE og_entitlements (
 event_id uuid NOT NULL, participant_id uuid NOT NULL, service_id uuid NOT NULL,
 served_at timestamptz, served_by uuid REFERENCES users(id), CHECK((served_at IS NULL)=(served_by IS NULL)),
 PRIMARY KEY(event_id,participant_id,service_id), FOREIGN KEY(event_id,participant_id) REFERENCES og_participants(event_id,id),
 FOREIGN KEY(event_id,service_id) REFERENCES og_services(event_id,id)
);
CREATE TABLE og_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_id uuid NOT NULL REFERENCES og_events(id), participant_id uuid,
 actor_id uuid NOT NULL REFERENCES users(id), action text NOT NULL, outcome text NOT NULL, detail jsonb NOT NULL DEFAULT '{}',
 at timestamptz NOT NULL DEFAULT clock_timestamp(), request_key uuid,
 FOREIGN KEY(event_id,participant_id) REFERENCES og_participants(event_id,id), UNIQUE(event_id,actor_id,request_key)
);
CREATE INDEX og_history_event ON og_history(event_id,id DESC);
