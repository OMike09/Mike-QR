ALTER TABLE feexpay_sandbox_pilot ADD COLUMN scenario text NOT NULL DEFAULT 'merchant'
 CHECK (scenario IN ('merchant','client'));
ALTER TABLE feexpay_sandbox_pilot DROP CONSTRAINT feexpay_sandbox_pilot_pkey,
 ADD PRIMARY KEY (venue_id,scenario);
