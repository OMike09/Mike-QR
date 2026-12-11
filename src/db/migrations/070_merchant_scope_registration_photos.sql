ALTER TABLE users ADD COLUMN merchant_manager_id uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX users_merchant_manager_idx ON users(merchant_manager_id) WHERE merchant_manager_id IS NOT NULL;
-- Ne reprendre que les créations corroborées par le journal et par l'attribution d'origine.
UPDATE users u SET merchant_manager_id=ur.granted_by
FROM user_roles ur JOIN users g ON g.id=ur.granted_by
WHERE ur.user_id=u.id AND ur.role_code='merchant' AND NOT g.is_platform_admin AND g.deleted_at IS NULL
AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=g.id AND r.role_code='platform_manager')
AND EXISTS(SELECT 1 FROM audit_log a WHERE a.actor_id=g.id AND a.entity_type='user' AND a.entity_id=u.id::text AND a.action='merchant.created');

CREATE TABLE registration_venue_photos (
 venue_id uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
 slot smallint NOT NULL CHECK(slot IN (1,2)),
 width integer NOT NULL CHECK(width BETWEEN 1 AND 1280),
 height integer NOT NULL CHECK(height BETWEEN 1 AND 1280),
 webp bytea NOT NULL CHECK(octet_length(webp) BETWEEN 1 AND 220000),
 checksum text NOT NULL,
 PRIMARY KEY(venue_id,slot), UNIQUE(venue_id,checksum)
);
