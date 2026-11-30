-- 012 — Espace client : suivi de commande sans compte, annulation par le client, préparation du paiement.
--
-- Principes :
--  • le numéro public (CMD-00012) reste affichable et NE DONNE AUCUN ACCÈS : il est court, donc
--    devinable par force brute. Le suivi repose sur un second identifiant aléatoire de 256 bits,
--    stocké uniquement sous forme hachée (sha256), comme un jeton de session ;
--  • l'annulation par le client n'invente pas un nouveau statut : elle passe par une DEMANDE,
--    que le personnel accepte ou refuse. Une commande déjà servie ne peut pas être annulée ;
--  • le paiement électronique n'est PAS simulé : on prépare le support (moyen choisi, statut),
--    la confirmation restant manuelle ou, plus tard, la réponse signée d'un prestataire.

CREATE TABLE IF NOT EXISTS order_tracking_tokens (
  order_id    identifiant PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  token_hash  jeton_hash  NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at  timestamptz
);
COMMENT ON TABLE order_tracking_tokens IS
  'Jeton de suivi d''une commande publique. Seul le haché est stocké : le jeton en clair n''existe que chez le client (URL et localStorage).';

-- Demandes d'annulation déposées par le client (elles n'annulent rien à elles seules).
CREATE TABLE IF NOT EXISTS order_cancel_requests (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  order_id    identifiant NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  reason      text        NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  decision    code_court  NOT NULL DEFAULT 'pending',  -- pending | accepted | refused
  decided_by  identifiant REFERENCES users(id),
  decision_note text      NOT NULL DEFAULT '',
  CHECK (decision IN ('pending', 'accepted', 'refused')),
  CHECK (length(reason) BETWEEN 3 AND 300)
);
CREATE INDEX IF NOT EXISTS order_cancel_requests_order_idx ON order_cancel_requests (order_id, requested_at DESC);
-- Une seule demande en attente par commande : un client qui insiste ne crée pas de file.
CREATE UNIQUE INDEX IF NOT EXISTS order_cancel_requests_pending_unique
  ON order_cancel_requests (order_id) WHERE decision = 'pending';

-- Moyen de paiement prévu par le client (aucune transaction n'est créée ici).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_payment_method code_court NOT NULL DEFAULT '';
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_client_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_client_payment_method_check
  CHECK (client_payment_method IN ('', 'cash', 'mobile_money', 'card', 'transfer'));

-- Trace des refus de commande publique : le client doit savoir POURQUOI (produit indisponible,
-- prix changé), et le marchand doit pouvoir en tenir compte.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_refusal_code code_court NOT NULL DEFAULT '';

-- Le numéro lisible est ce que voit le client : on accélère la recherche par (venue, numéro).
CREATE INDEX IF NOT EXISTS orders_number_per_venue_idx ON orders (venue_id, order_number) WHERE order_number IS NOT NULL;
