ALTER TABLE hotel_directory_access_codes ADD COLUMN seen_at timestamptz;
UPDATE hotel_directory_access_codes SET seen_at=now();
ALTER TABLE hotel_directory_access_codes ADD COLUMN distributed_at timestamptz, ADD COLUMN distributed_by uuid REFERENCES users(id);
CREATE TABLE hotel_directory_distributors (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 all_staff boolean NOT NULL DEFAULT false,
 selected uuid[] NOT NULL DEFAULT '{}'
);
CREATE INDEX hotel_directory_unseen ON hotel_directory_access_codes(recipient_id) WHERE seen_at IS NULL;

-- Ne pas rétablir automatiquement les permissions d’un compte déjà personnalisé par le PDG.
INSERT INTO user_permissions(user_id,permission_code,allowed,reason)
SELECT r.user_id,p.code,true,'Socle Gestionnaire Klean Services'
FROM user_roles r JOIN users u ON u.id=r.user_id CROSS JOIN permissions p
WHERE r.role_code='platform_manager' AND u.deleted_at IS NULL
AND p.code IN ('merchants.view','merchants.validate','merchants.refuse','merchants.suspend','merchants.archive',
 'managers.view','qr.view_all','stats.view_platform','announcements.manage','audit.view','support.manage',
 'settings.general','hotel.review','merchants.manage_devices')
AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action='manager.permissions_changed' AND a.entity_id=r.user_id::text)
ON CONFLICT(user_id,permission_code) DO NOTHING;
