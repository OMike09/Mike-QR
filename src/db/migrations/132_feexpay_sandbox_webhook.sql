ALTER TABLE feexpay_sandbox_pilot DROP CONSTRAINT feexpay_sandbox_pilot_scenario_check;
ALTER TABLE feexpay_sandbox_pilot ADD CONSTRAINT feexpay_sandbox_pilot_scenario_check
 CHECK (scenario IN ('merchant','client','refused','pending','webhook'));
ALTER TABLE feexpay_sandbox_pilot ADD COLUMN confirmed_by_webhook_at timestamptz;
CREATE TABLE feexpay_sandbox_webhook_deliveries (
 delivery_id text PRIMARY KEY,
 reference text NOT NULL REFERENCES feexpay_sandbox_pilot(reference),
 received_at timestamptz NOT NULL DEFAULT now()
);
