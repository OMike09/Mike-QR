-- Fondation inactive : aucune route ne crée ou ne confirme ces tentatives.
CREATE TABLE feexpay_order_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES venues(id),
 order_id uuid NOT NULL REFERENCES orders(id),
 amount_xof bigint NOT NULL CHECK (amount_xof > 0),
 currency text NOT NULL DEFAULT 'XOF' CHECK (currency='XOF'),
 shop text NOT NULL CHECK (length(shop) BETWEEN 1 AND 100),
 merchant_reference text NOT NULL UNIQUE CHECK (length(merchant_reference) BETWEEN 5 AND 40),
 provider_reference text UNIQUE CHECK (length(provider_reference) BETWEEN 5 AND 40),
 status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','pending','failed','review','applied')),
 applied_payment_id uuid UNIQUE REFERENCES payments(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 touched_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((status='applied')=(applied_payment_id IS NOT NULL)),
 CHECK (status NOT IN ('pending','applied') OR provider_reference IS NOT NULL)
);
CREATE UNIQUE INDEX feexpay_order_intents_one_open ON feexpay_order_intents(order_id)
 WHERE status IN ('reserved','pending','review','applied');
