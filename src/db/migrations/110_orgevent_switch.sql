INSERT INTO platform_settings(key,value,description)
VALUES ('ogevent.enabled','false'::jsonb,'Activation du module OrgEvent par le PDG')
ON CONFLICT(key) DO NOTHING;
