ALTER TABLE og_organizations DROP CONSTRAINT og_organizations_status_check;
ALTER TABLE og_organizations ADD CONSTRAINT og_organizations_status_check CHECK(status IN ('pending','approved','refused'));
ALTER TABLE og_organizations ADD COLUMN decision_reason text NOT NULL DEFAULT '';
CREATE INDEX og_pending_organizations ON og_organizations(created_at) WHERE status='pending';
