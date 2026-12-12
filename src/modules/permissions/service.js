'use strict';

// Résolution des permissions EFFECTIVES d'un utilisateur :
//   1. le PDG (users.is_platform_admin) obtient tout, toujours, sans exception ;
//   2. sinon, union des permissions de ses rôles ;
//   3. puis ses surcharges individuelles (allowed=true ajoute, allowed=false retire) ;
//   4. et, dans un établissement donné, une surcharge portée par le rattachement (venue_members.permissions).
// Le résultat est calculé à chaque requête depuis la base : retirer un droit prend effet
// immédiatement, sans reconnexion.

const { PERMISSIONS } = require('./catalog');

const ROLES = Object.freeze({
  PLATFORM_ADMIN: 'platform_admin',
  PLATFORM_MANAGER: 'platform_manager',
  MERCHANT: 'merchant',
  VENUE_MANAGER: 'venue_manager',
  WAITER: 'waiter',
  WAITRESS: 'waitress',
  CUSTOMER: 'customer',
});

async function loadUserAccess(pool, userId) {
  const { rows } = await pool.query(
    `SELECT u.id, u.display_name, u.status, u.status_reason, u.is_platform_admin, u.must_change_password,
            ARRAY(SELECT DISTINCT ur2.role_code::text FROM user_roles ur2 WHERE ur2.user_id = u.id) AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
      WHERE u.id = $1 AND u.deleted_at IS NULL
      GROUP BY u.id`, [userId]);
  if (!rows.length) return null;
  const user = rows[0];
  const { rows: rolePerms } = await pool.query(
    'SELECT permission_code FROM role_permissions WHERE role_code::text = ANY($1::text[])', [user.roles]);
  const { rows: extraPerms } = await pool.query(
    'SELECT permission_code FROM user_permissions WHERE user_id = $1 AND allowed = true', [userId]);
  const perms = [...rolePerms, ...extraPerms];
  const { rows: denied } = await pool.query(
    'SELECT permission_code FROM user_permissions WHERE user_id = $1 AND allowed = false', [userId]);
  const granted = new Set(perms.map((row) => row.permission_code));
  const restauration=require('./hotel-restaurant').permissions;
  const restaurationActive=user.roles.includes('hotel_employee')&&(await pool.query(`SELECT 1 FROM venue_members m JOIN hotel_activities h ON h.venue_id=m.venue_id JOIN venues v ON v.id=m.venue_id WHERE m.user_id=$1 AND m.role_code='hotel_employee' AND m.status='active' AND m.permissions->'hotel.restaurant'='true'::jsonb AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL LIMIT 1`,[userId])).rowCount>0;
  const hotelRestaurantDerived=new Set(restaurationActive?[...restauration].filter(p=>!granted.has(p)):[]);
  for(const p of hotelRestaurantDerived)granted.add(p);
  const revoked = new Set(denied.map((row) => row.permission_code));
  return {
    userId: user.id,
    displayName: user.display_name,
    status: user.status,
    statusReason: user.status_reason || '',
    isPlatformAdmin: user.is_platform_admin,
    mustChangePassword: user.must_change_password,
    roles: user.roles,
    // Pour le PDG, la liste complète est renvoyée : l'interface n'a pas à deviner ses droits.
    permissions: user.is_platform_admin ? new Set(PERMISSIONS) : granted,
    revoked, hotelRestaurantDerived,
    // Vérification utilisée par toutes les routes : aucune route ne teste un rôle « en dur ».
    can(permission) {
      if (user.is_platform_admin) return true;
      if (revoked.has(permission)) return false;
      return granted.has(permission);
    },
  };
}

module.exports = { loadUserAccess, ROLES };
