'use strict';

// Administration générale : création de comptes, attribution de rôles et de permissions,
// établissements, journal. Toutes ces routes exigent une permission `platform.*`, vérifiée en base.

const { badRequest, forbidden, notFound, conflict, unauthorized } = require('../http/http');
const { hashPassword, validatePassword } = require('../modules/security/passwords');

function registerAdminRoutes(app, { auth, audit, sessions }) {
  const guard = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    return context.auth.access;
  };

  // ---------------------------------------------------------------- utilisateurs
  app.get('/api/admin/users', async (context) => {
    guard(context, 'platform.manage_users');
    const search = String(context.query.get('search') || '').trim();
    const { rows } = await context.app.pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.is_platform_admin, u.created_at, u.last_login_at,
              COALESCE(array_agg(ur.role_code) FILTER (WHERE ur.role_code IS NOT NULL), '{}') AS roles
         FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id
        WHERE u.deleted_at IS NULL AND ($1 = '' OR u.display_name ILIKE '%'||$1||'%' OR u.email ILIKE '%'||$1||'%' OR u.username ILIKE '%'||$1||'%')
        GROUP BY u.id ORDER BY u.created_at DESC LIMIT 200`, [search]);
    return { data: rows };
  });

  app.post('/api/admin/users', async (context) => {
    const access = guard(context, 'platform.manage_users');
    const body = context.body || {};
    const check = validatePassword(body.password);
    if (!check.ok) throw badRequest(check.message, 'WEAK_PASSWORD');
    if (!body.displayName) throw badRequest('Le nom affiché est obligatoire.');
    const roles = Array.isArray(body.roles) ? body.roles : [];
    for (const role of roles) {
      if (!['platform_manager', 'merchant', 'venue_manager', 'waiter', 'waitress', 'customer'].includes(role)) {
        throw badRequest(`Rôle inconnu ou interdit : ${role}.`);
      }
    }
    const hash = await hashPassword(body.password);
    const client = await context.app.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password)
         VALUES ($1,$2,$3,$4,$5,'active',true) RETURNING id, display_name, email, username, created_at`,
        [body.email || null, body.username || null, String(body.displayName).slice(0, 160), body.phone || '', hash]);
      for (const role of roles) await client.query('INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,$2,$3)', [rows[0].id, role, access.userId]);
      await client.query('COMMIT');
      await audit.record({ actor: { userId: access.userId, displayName: access.displayName, roles: access.roles }, action: 'user.created',
        entityType: 'user', entityId: rows[0].id, summary: `Compte « ${rows[0].display_name} » créé avec les rôles : ${roles.join(', ') || 'aucun'}.`,
        ip: context.ip, requestId: context.requestId });
      return { data: rows[0] };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      if (error.code === '23505') throw conflict('Cet e-mail ou cet identifiant est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw error;
    } finally { client.release(); }
  });

  // Surcharge de permission : le PDG accorde ou retire un droit précis à un utilisateur.
  app.put('/api/admin/users/:userId/permissions/:permission', async (context) => {
    const access = guard(context, 'platform.manage_users');
    const { userId, permission } = context.params;
    const allowed = Boolean(context.body?.allowed);
    const known = await context.app.pool.query('SELECT 1 FROM permissions WHERE code = $1', [permission]);
    if (!known.rowCount) throw badRequest(`Permission inconnue : ${permission}.`);
    const exists = await context.app.pool.query('SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL', [userId]);
    if (!exists.rowCount) throw notFound('Utilisateur introuvable.');
    await context.app.pool.query(
      `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = EXCLUDED.allowed, reason = EXCLUDED.reason, granted_at = now()`,
      [userId, permission, allowed, String(context.body?.reason || '').slice(0, 500), access.userId]);
    await audit.record({ actor: { userId: access.userId, displayName: access.displayName, roles: access.roles },
      action: allowed ? 'permission.granted' : 'permission.revoked', entityType: 'user', entityId: userId,
      summary: `Permission ${permission} ${allowed ? 'accordée' : 'retirée'} explicitement.`, ip: context.ip, requestId: context.requestId });
    return { data: { userId, permission, allowed } };
  });

  // ---------------------------------------------------------------- établissements (vue PDG)
  app.get('/api/admin/venues', async (context) => {
    guard(context, 'platform.manage_venues');
    const { rows } = await context.app.pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, v.status, v.city, v.created_at,
              u.display_name AS owner_name, u.email AS owner_email
         FROM venues v JOIN users u ON u.id = v.owner_id
        WHERE v.deleted_at IS NULL ORDER BY v.created_at DESC`);
    return { data: rows };
  });

  // ---------------------------------------------------------------- journal
  app.get('/api/admin/audit', async (context) => {
    guard(context, 'platform.view_audit');
    const limit = Math.min(500, Number(context.query.get('limit') || 100));
    const { rows } = await context.app.pool.query(
      `SELECT id, occurred_at, actor_label, actor_role, venue_id, action, entity_type, entity_id, summary
         FROM audit_log ORDER BY occurred_at DESC LIMIT $1`, [limit]);
    return { data: rows };
  });

  // ---------------------------------------------------------------- sessions (sécurité)
  app.get('/api/admin/sessions', async (context) => {
    guard(context, 'platform.manage_users');
    const { rows } = await context.app.pool.query(
      `SELECT s.id, s.user_id, u.display_name, s.created_at, s.last_seen_at, s.absolute_expires_at, s.revoked_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.absolute_expires_at > now()
        ORDER BY s.last_seen_at DESC LIMIT 200`);
    return { data: rows };
  });

  app.delete('/api/admin/sessions/:sessionId', async (context) => {
    const access = guard(context, 'platform.manage_users');
    const { rowCount } = await context.app.pool.query(
      "UPDATE sessions SET revoked_at = now(), revoked_reason = 'admin_revoke' WHERE id = $1 AND revoked_at IS NULL", [context.params.sessionId]);
    if (!rowCount) throw notFound('Session introuvable ou déjà fermée.');
    await audit.record({ actor: { userId: access.userId, displayName: access.displayName, roles: access.roles },
      action: 'session.revoked', entityType: 'session', entityId: context.params.sessionId,
      summary: 'Session révoquée par le PDG.', ip: context.ip, requestId: context.requestId });
    return { data: { ok: true } };
  });
}

module.exports = { registerAdminRoutes };
