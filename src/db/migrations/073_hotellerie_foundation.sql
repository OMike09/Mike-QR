-- Activité distincte du type historique : un Bar validé conserve son type et ses données.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE hotel_activities (
  venue_id uuid PRIMARY KEY REFERENCES venues(id),
  activated_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid REFERENCES users(id),
  suspended_at timestamptz,
  check_in time NOT NULL DEFAULT '14:00',
  check_out time NOT NULL DEFAULT '11:00'
);
-- Les hôtels déjà actifs restent tels quels ; les inscriptions en attente ne sont pas activées.
INSERT INTO hotel_activities(venue_id)
SELECT id FROM venues WHERE venue_type='hotel' AND status='active' AND deleted_at IS NULL;

CREATE FUNCTION hotel_activer_inscription() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.venue_type='hotel' AND NEW.status='active' AND NEW.deleted_at IS NULL THEN
    INSERT INTO hotel_activities(venue_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER hotel_activer_inscription AFTER INSERT OR UPDATE OF status ON venues
FOR EACH ROW EXECUTE FUNCTION hotel_activer_inscription();

CREATE TABLE hotel_activity_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES venues(id),
  requester_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','refused')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewer_id uuid REFERENCES users(id),
  note text NOT NULL DEFAULT '' CHECK(length(note)<=1000)
);
CREATE UNIQUE INDEX hotel_activity_request_pending ON hotel_activity_requests(venue_id) WHERE status='pending';

CREATE TABLE hotel_room_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
  archived_at timestamptz,
  UNIQUE (id,venue_id)
);
CREATE UNIQUE INDEX hotel_room_categories_name ON hotel_room_categories(venue_id,lower(btrim(name))) WHERE archived_at IS NULL;

CREATE TABLE hotel_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
  category_id uuid,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK(length(description)<=2000),
  equipment text NOT NULL DEFAULT '' CHECK(length(equipment)<=2000),
  capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 100),
  nightly_xof integer NOT NULL CHECK(nightly_xof BETWEEN 0 AND 100000000),
  hourly_xof integer CHECK(hourly_xof BETWEEN 0 AND 100000000),
  state text NOT NULL DEFAULT 'available' CHECK(state IN ('available','occupied','cleaning','unavailable')),
  book_from timestamptz,
  book_until timestamptz,
  CHECK(book_from IS NULL OR book_until IS NULL OR book_from<book_until),
  photo_1 uuid REFERENCES media(id),
  photo_2 uuid REFERENCES media(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (id,venue_id),
  FOREIGN KEY (category_id,venue_id) REFERENCES hotel_room_categories(id,venue_id)
);
CREATE UNIQUE INDEX hotel_rooms_name ON hotel_rooms(venue_id,lower(btrim(name))) WHERE archived_at IS NULL;

-- Réservations confirmées et blocages partagent la même contrainte d'exclusion.
-- [arrivée, départ) autorise le départ et l'arrivée de deux clients à la même heure.
CREATE TABLE hotel_room_schedule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL,
  room_id uuid NOT NULL,
  reference text NOT NULL UNIQUE,
  kind text NOT NULL CHECK(kind IN ('nightly','hourly','block')),
  state text NOT NULL CHECK(state IN ('pending','confirmed','refused','cancelled','completed')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
  guest_name text NOT NULL DEFAULT '' CHECK(length(guest_name)<=120),
  guest_phone text NOT NULL DEFAULT '' CHECK(length(guest_phone)<=32),
  status_token_hash text UNIQUE,
  amount_xof integer CHECK(amount_xof>=0),
  reason text NOT NULL DEFAULT '' CHECK(length(reason)<=1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(room_id,venue_id) REFERENCES hotel_rooms(id,venue_id),
  CHECK(kind <> 'block' OR state IN ('confirmed','cancelled')),
  EXCLUDE USING gist (room_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&)
    WHERE (state IN ('confirmed','completed'))
);
CREATE INDEX hotel_room_schedule_venue_dates ON hotel_room_schedule(venue_id,starts_at,ends_at);

INSERT INTO permissions(code,label,category) VALUES
 ('hotel.rooms','Gérer les chambres','Hôtellerie'),
 ('hotel.reservations','Gérer les réservations hôtelières','Hôtellerie'),
 ('hotel.review','Examiner les demandes Hôtellerie','Hôtellerie');
INSERT INTO role_permissions(role_code,permission_code) VALUES ('merchant','hotel.rooms'),('merchant','hotel.reservations');
ALTER TABLE media DROP CONSTRAINT media_kind_check;
ALTER TABLE media ADD CONSTRAINT media_kind_check CHECK (kind IN ('logo','cover','product','category','hotel_room'));

CREATE TABLE hotel_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL REFERENCES hotel_room_schedule(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  amount_xof integer NOT NULL CHECK(amount_xof BETWEEN 1 AND 100000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(reservation_id)
);
