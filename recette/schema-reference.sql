-- Module fermé par défaut : aucun changement de facturation et aucun tirage rétroactif.
CREATE TABLE venue_gift_controls (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 mode text NOT NULL DEFAULT 'disabled' CHECK(mode IN ('enabled','hidden','blocked','disabled'))
);
CREATE TABLE gift_campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), venue_id uuid NOT NULL REFERENCES venues(id),
 kind text NOT NULL CHECK(kind IN ('order','hotel')), title text NOT NULL CHECK(length(title) BETWEEN 2 AND 120),
 target text NOT NULL CHECK(target IN ('all','tables','public','directory')),
 table_ids uuid[] NOT NULL DEFAULT '{}', strategy text NOT NULL CHECK(strategy IN ('rank','random')),
 ranks int[] NOT NULL DEFAULT '{}', chance int NOT NULL CHECK(chance BETWEEN 1 AND 100),
 quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 1000), awarded int NOT NULL DEFAULT 0,
 paid_rank int NOT NULL DEFAULT 0, fixed_day date, active boolean NOT NULL DEFAULT true,
 created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(awarded BETWEEN 0 AND quantity), CHECK(kind='hotel' OR fixed_day IS NULL),
 CHECK((kind='order' AND target IN ('all','tables','public')) OR (kind='hotel' AND target IN ('all','directory')))
);
CREATE UNIQUE INDEX gift_one_active_campaign ON gift_campaigns(venue_id,kind) WHERE active;
CREATE TABLE gift_draws (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES gift_campaigns(id),
 venue_id uuid NOT NULL REFERENCES venues(id), paid_rank int NOT NULL, order_id uuid UNIQUE REFERENCES orders(id),
 stay_id uuid UNIQUE REFERENCES hotel_room_schedule(id), code text UNIQUE,
 revealed_at timestamptz, redeemed_at timestamptz, redeemed_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), scheduled_day date,
 CHECK((order_id IS NULL)<>(stay_id IS NULL)), CHECK(redeemed_at IS NULL OR (code IS NOT NULL AND revealed_at IS NOT NULL)),
 UNIQUE(campaign_id,paid_rank)
);
CREATE INDEX gift_draws_venue_latest ON gift_draws(venue_id,created_at DESC);
ALTER TABLE hotel_room_schedule ADD COLUMN gift_directory_origin boolean NOT NULL DEFAULT false;

