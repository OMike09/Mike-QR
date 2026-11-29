-- ============================================================================================
-- 004 — QR CODES, COMMANDES, PAIEMENTS, NOTIFICATIONS, AUDIT.
-- Les opérations sensibles (commande, paiement) passent par des transactions et des contraintes
-- qui rendent les doublons impossibles même en cas de double clic.
-- ============================================================================================

-- ------------------------------------------------------------------ QR codes
-- Un QR de table pointe vers /q/<code> : le code est opaque, jamais un identifiant séquentiel.
CREATE TABLE qr_codes (
  id               identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id         identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  service_point_id identifiant REFERENCES service_points(id) ON DELETE SET NULL,
  public_code      varchar(24) NOT NULL,
  kind             code_court NOT NULL DEFAULT 'table' CHECK (kind IN ('table','menu','venue','product')),
  label            libelle NOT NULL DEFAULT '',
  artwork          jsonb NOT NULL DEFAULT '{}'::jsonb,     -- apparence réglée par le PDG
  is_active        boolean NOT NULL DEFAULT true,
  scan_count       integer NOT NULL DEFAULT 0 CHECK (scan_count >= 0),
  last_scan_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT qr_table_sans_point_interdit CHECK (kind <> 'table' OR service_point_id IS NOT NULL)
);
CREATE UNIQUE INDEX qr_codes_public_unique ON qr_codes (public_code);
-- Un seul QR actif par table : deux affiches différentes pour la même table seraient une faute.
CREATE UNIQUE INDEX qr_codes_un_par_table ON qr_codes (service_point_id)
  WHERE kind = 'table' AND is_active AND deleted_at IS NULL;
CREATE INDEX qr_codes_venue_idx ON qr_codes (venue_id) WHERE deleted_at IS NULL;
CREATE TRIGGER qr_codes_updated_at BEFORE UPDATE ON qr_codes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE qr_scans (
  id          bigserial PRIMARY KEY,
  qr_code_id  identifiant NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  scanned_at  timestamptz NOT NULL DEFAULT now(),
  ip_hash     jeton_hash,
  user_agent  text NOT NULL DEFAULT ''
);
CREATE INDEX qr_scans_venue_idx ON qr_scans (venue_id, scanned_at DESC);

-- ------------------------------------------------------------------ commandes
CREATE TABLE orders (
  id               identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id         identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  reference        varchar(20) NOT NULL,
  -- Clé d'idempotence fournie par le client : un double envoi ne crée pas deux commandes.
  idempotency_key  varchar(80) NOT NULL,
  service_point_id identifiant REFERENCES service_points(id) ON DELETE SET NULL,
  qr_code_id       identifiant REFERENCES qr_codes(id) ON DELETE SET NULL,
  customer_id      identifiant REFERENCES users(id) ON DELETE SET NULL,   -- NULL : commande sans compte
  customer_name    varchar(120) NOT NULL DEFAULT '',
  customer_phone   telephone NOT NULL DEFAULT '',
  customer_note    text NOT NULL DEFAULT '',
  status           code_court NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','confirmed','preparing','ready','served','completed','cancelled')),
  subtotal_xof     montant_xof NOT NULL DEFAULT 0,
  discount_xof     montant_xof NOT NULL DEFAULT 0,
  total_xof        montant_xof NOT NULL DEFAULT 0,
  payment_status   code_court NOT NULL DEFAULT 'unpaid'
                   CHECK (payment_status IN ('unpaid','partial','paid','refunded')),
  created_by       identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  confirmed_at     timestamptz,
  completed_at     timestamptz,
  cancelled_at     timestamptz,
  cancel_reason    text NOT NULL DEFAULT '',
  CONSTRAINT orders_total_coherent CHECK (total_xof = subtotal_xof - discount_xof + 0)
);
CREATE UNIQUE INDEX orders_idempotence_unique ON orders (venue_id, idempotency_key);
CREATE UNIQUE INDEX orders_reference_unique ON orders (venue_id, reference);
CREATE INDEX orders_venue_idx ON orders (venue_id, created_at DESC);
CREATE INDEX orders_statut_idx ON orders (venue_id, status) WHERE status NOT IN ('completed','cancelled');
CREATE INDEX orders_client_idx ON orders (customer_id) WHERE customer_id IS NOT NULL;
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE order_items (
  id             identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       identifiant NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id     identifiant REFERENCES products(id) ON DELETE SET NULL,
  -- Le nom et le prix sont COPIÉS au moment de la commande : un changement de tarif ne réécrit
  -- jamais une addition déjà servie.
  product_name   libelle NOT NULL,
  unit_price_xof montant_xof NOT NULL,
  quantity       integer NOT NULL CHECK (quantity > 0),
  options        jsonb NOT NULL DEFAULT '[]'::jsonb,
  line_total_xof montant_xof NOT NULL,
  note           text NOT NULL DEFAULT '',
  CONSTRAINT order_items_total_coherent CHECK (line_total_xof = unit_price_xof * quantity)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

-- Mouvements de stock : jamais un simple champ « stock » modifié à l'aveugle.
CREATE TABLE stock_movements (
  id          bigserial PRIMARY KEY,
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  product_id  identifiant NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  order_id    identifiant REFERENCES orders(id) ON DELETE SET NULL,
  delta       integer NOT NULL,
  reason      code_court NOT NULL CHECK (reason IN ('order','cancel','restock','adjustment','loss')),
  created_by  identifiant REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_produit_idx ON stock_movements (product_id, created_at DESC);

-- ------------------------------------------------------------------ paiements
CREATE TABLE payments (
  id             identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id       identifiant NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  order_id       identifiant NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  amount_xof     montant_xof NOT NULL CHECK (amount_xof > 0),
  method         code_court NOT NULL CHECK (method IN ('cash','mobile_money','card','transfer','other')),
  status         code_court NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','confirmed','failed','refunded')),
  reference      code_court NOT NULL DEFAULT '',           -- référence opérateur (Wave, Orange…)
  received_by    identifiant REFERENCES users(id) ON DELETE SET NULL,
  confirmed_by   identifiant REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_idx ON payments (order_id);
CREATE INDEX payments_venue_idx ON payments (venue_id, created_at DESC);
-- Un paiement confirmé ne peut pas être enregistré deux fois avec la même référence opérateur.
CREATE UNIQUE INDEX payments_reference_unique ON payments (venue_id, method, reference)
  WHERE reference <> '' AND status = 'confirmed';

-- ------------------------------------------------------------------ notifications
CREATE TABLE notifications (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     identifiant REFERENCES users(id) ON DELETE CASCADE,
  venue_id    identifiant REFERENCES venues(id) ON DELETE CASCADE,
  kind        code_court NOT NULL,
  title       libelle NOT NULL,
  body        text NOT NULL DEFAULT '',
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;

-- ------------------------------------------------------------------ journal d'audit
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id    identifiant REFERENCES users(id) ON DELETE SET NULL,
  actor_label text NOT NULL DEFAULT '',
  actor_role  code_court NOT NULL DEFAULT '',
  venue_id    identifiant REFERENCES venues(id) ON DELETE SET NULL,
  action      code_court NOT NULL,
  entity_type code_court NOT NULL DEFAULT '',
  entity_id   text NOT NULL DEFAULT '',
  summary     text NOT NULL DEFAULT '',
  before_data jsonb,
  after_data  jsonb,
  ip_hash     jeton_hash,
  request_id  code_court NOT NULL DEFAULT ''
);
CREATE INDEX audit_log_venue_idx ON audit_log (venue_id, occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, occurred_at DESC);
CREATE INDEX audit_log_action_idx ON audit_log (action, occurred_at DESC);
-- Immuabilité : ni modification ni suppression, même par une requête SQL directe.
CREATE TRIGGER audit_log_immuable_update BEFORE UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION refuser_modification_audit();
CREATE TRIGGER audit_log_immuable_delete BEFORE DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION refuser_modification_audit();

-- ------------------------------------------------------------------ abonnements (préparation)
-- Aucune logique commerciale en phase 1, mais la structure existe pour ne pas la rétro-adapter.
CREATE TABLE plans (
  code        code_court PRIMARY KEY,
  label       libelle NOT NULL,
  price_xof   montant_xof NOT NULL DEFAULT 0,
  limits      jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {max_venues, max_staff, max_products, features:[]}
  is_active   boolean NOT NULL DEFAULT true
);
CREATE TABLE subscriptions (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  plan_code   code_court NOT NULL REFERENCES plans(code) ON DELETE RESTRICT,
  status      code_court NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing','active','past_due','cancelled')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_venue_idx ON subscriptions (venue_id) WHERE status IN ('trialing','active');
