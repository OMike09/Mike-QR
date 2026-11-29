-- ============================================================================================
-- 011 — PHASE 5 : COMMANDES ET ESPACE DU PERSONNEL
--
-- Ajouts ciblés, sans remodelage des phases 1 à 4 :
--   • numérotation lisible « CMD-00001 » par établissement (séquence en base, jamais calculée
--     côté client) — la référence technique existante reste en place ;
--   • historique des changements de statut (qui, quand, quel statut, d'où venait la commande) ;
--   • signalement « produit indisponible » sur une ligne de commande ;
--   • suivi du traitement (acceptée / refusée / servie : auteur et heure) ;
--   • journal d'audit : résultat de l'opération, compte concerné, accès par le personnel ;
--   • code employé sur le rattachement à l'établissement ;
--   • annonce interne « nouvelle commande » pour le temps réel (reprise des commandes manquées).
-- ============================================================================================

-- ------------------------------------------------------------------ numérotation CMD-00001
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS order_number   bigint,
  ADD COLUMN IF NOT EXISTS accepted_at    timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_by    identifiant REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refused_at     timestamptz,
  ADD COLUMN IF NOT EXISTS refused_by     identifiant REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS refusal_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS served_at      timestamptz,
  ADD COLUMN IF NOT EXISTS served_by      identifiant REFERENCES users(id) ON DELETE SET NULL;

-- Numéros des commandes déjà enregistrées (bases de démonstration) : ordre chronologique PAR
-- établissement. Deux établissements peuvent donc avoir chacun leur « CMD-00001 ».
WITH numerotees AS (
  SELECT id, row_number() OVER (PARTITION BY venue_id ORDER BY created_at, id) AS rang
    FROM orders WHERE order_number IS NULL
)
UPDATE orders SET order_number = numerotees.rang FROM numerotees WHERE orders.id = numerotees.id;

-- Numérotation PAR ÉTABLISSEMENT, attribuée par la base elle-même : impossible de l'imposer depuis
-- le code, et deux commandes simultanées ne peuvent pas recevoir le même numéro (verrou de ligne).
CREATE OR REPLACE FUNCTION orders_numero() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE suivant bigint;
BEGIN
  IF NEW.order_number IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('commande:' || NEW.venue_id::text));
    SELECT COALESCE(max(order_number), 0) + 1 INTO suivant FROM orders WHERE venue_id = NEW.venue_id;
    NEW.order_number := suivant;
    NEW.reference := 'CMD-' || lpad(suivant::text, 5, '0');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS orders_numero_auto ON orders;
CREATE TRIGGER orders_numero_auto BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION orders_numero();

-- Unicité du numéro DANS un établissement. Le numéro reste lisible par le personnel ; la
-- référence complète affichée à l'écran ajoute le code de l'établissement (voir l'API), car
-- « CMD-00003 » existe légitimement dans plusieurs établissements.
CREATE UNIQUE INDEX IF NOT EXISTS orders_number_unique ON orders (venue_id, order_number) WHERE order_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_number_lookup ON orders (order_number);
-- Recherche de l'historique (phase 5) : par établissement, statut et date ; par table ; par client.
CREATE INDEX IF NOT EXISTS orders_history_idx ON orders (venue_id, created_at DESC, status);
CREATE INDEX IF NOT EXISTS orders_table_idx ON orders (service_point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_customer_name_idx ON orders (venue_id, lower(customer_name));

-- ------------------------------------------------------------------ nouveaux droits (phase 5)
INSERT INTO permissions (code, label, category) VALUES
  ('orders.accept', 'Accepter une commande',                    'commandes'),
  ('orders.refuse', 'Refuser une commande avec motif',          'commandes'),
  ('orders.edit',   'Modifier les articles d''une commande',    'commandes')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, category = EXCLUDED.category;

-- Hiérarchie par défaut, sans tout donner à tout le monde :
--   • le marchand et le gérant acceptent, refusent et annulent ;
--   • le serveur et la serveuse acceptent et font avancer une commande, mais ne refusent pas
--     (un refus engage l'établissement) et n'annulent pas.
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'merchant', code FROM permissions
WHERE code IN ('orders.accept','orders.refuse','orders.edit') ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT 'venue_manager', code FROM permissions
WHERE code IN ('orders.accept','orders.refuse','orders.edit') ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code)
SELECT role, code FROM (VALUES ('waiter'),('waitress')) AS r(role), permissions
WHERE code IN ('orders.accept') ON CONFLICT DO NOTHING;

-- Statut « Refusée » : le cycle de vie de la phase 5 l'ajoute au contrôle de la base.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('pending','confirmed','preparing','ready','served','completed','cancelled','refused'));

-- ------------------------------------------------------------------ historique des statuts
CREATE TABLE IF NOT EXISTS order_status_history (
  id           bigserial PRIMARY KEY,
  venue_id     identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  order_id     identifiant NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  status       code_court NOT NULL,
  from_status  code_court,
  payment_status code_court,
  actor_id     identifiant REFERENCES users(id) ON DELETE SET NULL,
  actor_label  libelle NOT NULL DEFAULT '',
  reason       text NOT NULL DEFAULT '',
  source       code_court NOT NULL DEFAULT 'staff'
               CHECK (source IN ('staff','public','system')),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_status_history_order_idx ON order_status_history (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_status_history_venue_idx ON order_status_history (venue_id, created_at DESC);

-- Reprise de l'existant : une ligne « état initial » par commande déjà en base.
INSERT INTO order_status_history (venue_id, order_id, status, from_status, payment_status, actor_label, reason, source, created_at)
SELECT o.venue_id, o.id, o.status, NULL, o.payment_status, 'Reprise de la phase 4', 'État au moment de la migration.', 'system', o.created_at
  FROM orders o
 WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id);

-- ------------------------------------------------------------------ lignes de commande
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS unavailable_reported_at timestamptz,
  ADD COLUMN IF NOT EXISTS unavailable_reason      text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS unavailable_by          identifiant REFERENCES users(id) ON DELETE SET NULL;

-- ------------------------------------------------------------------ journal d'audit
ALTER TABLE audit_log
  ADD COLUMN IF NOT EXISTS result       code_court NOT NULL DEFAULT 'success',
  ADD COLUMN IF NOT EXISTS target_user_id identifiant REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS audit_log_result_idx ON audit_log (venue_id, result, occurred_at DESC);

-- ------------------------------------------------------------------ personnel
ALTER TABLE venue_members
  ADD COLUMN IF NOT EXISTS employee_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS permissions_granted_by identifiant REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS venue_members_employee_code_unique
  ON venue_members (venue_id, lower(employee_code)) WHERE employee_code <> '' AND status <> 'removed';

-- ------------------------------------------------------------------ temps réel : annonces
-- Une ligne par commande : le personnel qui se reconnecte récupère ce qu'il a manqué
-- (created_at postérieur à sa dernière lecture), sans WebSocket côté serveur.
CREATE TABLE IF NOT EXISTS order_announcements (
  order_id   identifiant PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  venue_id   identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_announcements_venue_idx ON order_announcements (venue_id, created_at DESC);

CREATE OR REPLACE FUNCTION orders_annonce() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO order_announcements (order_id, venue_id, created_at) VALUES (NEW.id, NEW.venue_id, now())
  ON CONFLICT (order_id) DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS orders_annonce_auto ON orders;
CREATE TRIGGER orders_annonce_auto AFTER INSERT ON orders FOR EACH ROW EXECUTE FUNCTION orders_annonce();
