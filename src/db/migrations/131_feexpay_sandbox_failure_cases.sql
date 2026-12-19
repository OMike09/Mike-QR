ALTER TABLE feexpay_sandbox_pilot DROP CONSTRAINT feexpay_sandbox_pilot_scenario_check;
ALTER TABLE feexpay_sandbox_pilot ADD CONSTRAINT feexpay_sandbox_pilot_scenario_check
 CHECK (scenario IN ('merchant','client','refused','pending'));
