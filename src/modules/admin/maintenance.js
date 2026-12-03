'use strict';

// Planification de maintenance : fenêtres ciblées, exemptions et trace d'audit.
const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const { smallImage } = require('../media/small-image');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FUNCTIONS = Object.freeze({
  'api.write': 'Toutes les écritures API', orders: 'Commandes', payments: 'Paiements',
  catalog: 'Catalogue', stock: 'Stocks et approvisionnements', service: 'Tables et QR',
  registration: 'Inscriptions', admin: 'Administration',
});
const TARGETS = new Set(['all', 'venue', 'role', 'function']);

function createMaintenanceService({ pool }) {
  const texte = (value, max) => String(value ?? '').trim().slice(0, max);
  const panneau = (value = {}) => {
    const { icon, color, note, logo } = value || {};
    return { icon: ['🚧', '🛠️', 'ℹ️'].includes(icon) ? icon : '🚧',
      color: /^#[a-f0-9]{6}$/i.test(color || '') ? color : '#0c7668', note: texte(note, 300),
      logo: /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpe?g|webp)$/i.test(logo || '') ? logo : smallImage(logo) };
  };
  const idValide = (value) => UUID.test(String(value || ''));
  const dateValide = (value, name) => {
    const parsed = new Date(value);
    if (!value || Number.isNaN(parsed.getTime())) throw badRequest(`Date de ${name} invalide.`, 'MAINTENANCE_DATE');
    return parsed.toISOString();
  };
  const normaliserCibles = async (targets, db) => {
    if (!Array.isArray(targets) || targets.length < 1 || targets.length > 20) {
      throw badRequest('Indiquez de 1 à 20 cibles de maintenance.', 'MAINTENANCE_TARGETS');
    }
    const clean = [];
    for (const raw of targets) {
      const type = String(raw?.type || raw?.targetType || '');
      if (!TARGETS.has(type)) throw badRequest('Type de cible de maintenance invalide.', 'MAINTENANCE_TARGET_TYPE');
      let value = String(raw?.value ?? raw?.targetValue ?? '').trim();
      if (type === 'all') value = '*';
      else if (!value) throw badRequest('La valeur d’une cible est obligatoire.', 'MAINTENANCE_TARGET_VALUE');
      if (type === 'venue') {
        if (!idValide(value)) throw badRequest('Identifiant d’établissement invalide.', 'MAINTENANCE_TARGET_VENUE');
        const exists = await db.query('SELECT 1 FROM venues WHERE id=$1 AND deleted_at IS NULL', [value]);
        if (!exists.rowCount) throw notFound('Établissement introuvable.', 'MAINTENANCE_VENUE_NOT_FOUND');
      }
      if (type === 'role') {
        const exists = await db.query('SELECT 1 FROM roles WHERE code=$1', [value]);
        if (!exists.rowCount) throw badRequest('Rôle de cible inconnu.', 'MAINTENANCE_TARGET_ROLE');
      }
      if (type === 'function' && !Object.hasOwn(FUNCTIONS, value)) {
        throw badRequest('Fonction de cible inconnue.', 'MAINTENANCE_TARGET_FUNCTION');
      }
      clean.push({ type, value });
    }
    const uniques = [...new Map(clean.map((target) => [`${target.type}:${target.value}`, target])).values()];
    if (uniques.some((target) => target.type === 'all')) return [{ type: 'all', value: '*' }];
    return uniques;
  };

  async function journaliser(db, { actor, action, entityId, summary, before, after, requestId = '' }) {
    await db.query(
      `INSERT INTO audit_log (actor_id,actor_label,actor_role,action,entity_type,entity_id,summary,before_data,after_data,request_id)
       VALUES ($1,$2,$3,$4,'maintenance',$5,$6,$7::jsonb,$8::jsonb,$9)`,
      [actor?.userId || null, actor?.displayName || 'Administration', (actor?.roles || []).join(''),
        action, String(entityId || ''), summary, before === undefined ? null : JSON.stringify(before),
        JSON.stringify(after ?? {}), requestId]);
  }

  const SELECT_DETAIL = `
    SELECT w.id,w.title,w.message,w.panel,w.blocking,w.status,w.starts_at,w.ends_at,w.created_by,w.created_at,w.updated_at,
           CASE WHEN w.status='cancelled' THEN 'cancelled'
                WHEN w.status='completed' THEN 'completed'
                WHEN w.starts_at>now() THEN 'scheduled'
                WHEN w.ends_at<=now() THEN 'completed'
                ELSE 'active' END AS effective_status,
           COALESCE((SELECT jsonb_agg(jsonb_build_object(
             'id',t.id,'type',t.target_type,'value',t.target_value,
             'label',CASE t.target_type
               WHEN 'all' THEN 'Tout le monde'
               WHEN 'venue' THEN COALESCE(v.name,t.target_value)
               WHEN 'role' THEN COALESCE(r.label,t.target_value)
               WHEN 'function' THEN COALESCE($2::jsonb->>t.target_value,t.target_value)
             END
           ) ORDER BY t.target_type,t.target_value)
             FROM maintenance_targets t
             LEFT JOIN venues v ON t.target_type='venue' AND v.id::text=t.target_value
             LEFT JOIN roles r ON t.target_type='role' AND r.code=t.target_value
            WHERE t.window_id=w.id),'[]'::jsonb) AS targets,
           COALESCE((SELECT jsonb_agg(jsonb_build_object(
             'userId',e.user_id,'displayName',u.display_name,'username',u.username,'reason',e.reason,'createdAt',e.created_at
           ) ORDER BY u.display_name)
             FROM maintenance_exemptions e JOIN users u ON u.id=e.user_id
            WHERE e.window_id=w.id),'[]'::jsonb) AS exemptions
      FROM maintenance_windows w`;

  async function lire(windowId, db = pool) {
    if (!idValide(windowId)) throw badRequest('Identifiant de maintenance invalide.', 'MAINTENANCE_ID');
    const { rows } = await db.query(`${SELECT_DETAIL} WHERE w.id=$1`, [windowId, JSON.stringify(FUNCTIONS)]);
    if (!rows.length) throw notFound('Fenêtre de maintenance introuvable.', 'MAINTENANCE_NOT_FOUND');
    return rows[0];
  }

  async function lister({ limit = 100 } = {}) {
    const n = Number(limit);
    const taille = Number.isSafeInteger(n) && n > 0 ? Math.min(200, n) : 100;
    const { rows } = await pool.query(
      `${SELECT_DETAIL} WHERE $1::uuid IS NULL ORDER BY w.starts_at DESC,w.created_at DESC LIMIT $3`,
      [null, JSON.stringify(FUNCTIONS), taille]);
    return rows;
  }

  async function options() {
    const [venues, roles, users] = await Promise.all([
      pool.query(`SELECT id,name,slug FROM venues WHERE deleted_at IS NULL ORDER BY name LIMIT 1000`),
      pool.query(`SELECT code,label FROM roles ORDER BY label`),
      pool.query(`SELECT id,display_name,username,email, ARRAY(SELECT role_code::text FROM user_roles WHERE user_id=users.id) AS roles FROM users
        WHERE deleted_at IS NULL AND status IN ('active','activated') ORDER BY display_name LIMIT 1000`),
    ]);
    return { venues: venues.rows, roles: roles.rows, users: users.rows, functions: Object.entries(FUNCTIONS).map(([code,label]) => ({ code,label })) };
  }

  async function creer(input = {}, { actor, requestId = '' } = {}) {
    const title = texte(input.title, 160);
    const message = texte(input.message, 2000);
    const startsAt = dateValide(input.startsAt ?? input.starts_at, 'début');
    const endsAt = dateValide(input.endsAt ?? input.ends_at, 'fin');
    if (title.length < 3) throw badRequest('Le titre doit contenir au moins 3 caractères.', 'MAINTENANCE_TITLE');
    if (message.length < 5) throw badRequest('Le message doit contenir au moins 5 caractères.', 'MAINTENANCE_MESSAGE');
    if (new Date(endsAt) <= new Date(startsAt)) throw badRequest('La fin doit être postérieure au début.', 'MAINTENANCE_RANGE');
    return withTransaction(pool, async (db) => {
      const targets = await normaliserCibles(input.targets, db);
      if (input.blocking === true && targets.some(t => t.type === 'function')) throw badRequest('Choisissez un rôle, un établissement ou tout le monde pour un blocage.', 'MAINTENANCE_BLOCKING_TARGET');
      const { rows } = await db.query(
        `INSERT INTO maintenance_windows (title,message,status,starts_at,ends_at,created_by,blocking,panel)
         VALUES ($1,$2,'scheduled',$3::timestamptz,$4::timestamptz,$5,$6,$7) RETURNING id`,
        [title, message, startsAt, endsAt, actor?.userId || null, input.blocking === true, panneau(input.panel)]);
      const id = rows[0].id;
      for (const target of targets) {
        await db.query(
          `INSERT INTO maintenance_targets (window_id,target_type,target_value) VALUES ($1,$2,$3)`,
          [id, target.type, target.value]);
      }
      await journaliser(db, { actor, action: 'maintenance.scheduled', entityId: id,
        summary: `Maintenance « ${title} » planifiée.`, after: { title, startsAt, endsAt, targets, blocking: input.blocking === true }, requestId });
      return lire(id, db);
    });
  }

  async function modifier(windowId, input = {}, { actor, requestId = '' } = {}) {
    if (!idValide(windowId)) throw badRequest('Identifiant de maintenance invalide.', 'MAINTENANCE_ID');
    return withTransaction(pool, async (db) => {
      const before = (await db.query(
        `SELECT id,title,message,panel,blocking,status,starts_at,ends_at FROM maintenance_windows WHERE id=$1 FOR UPDATE`, [windowId])).rows[0];
      if (!before) throw notFound('Fenêtre de maintenance introuvable.', 'MAINTENANCE_NOT_FOUND');
      if (before.status !== 'scheduled' || new Date(before.ends_at) <= new Date()) {
        throw conflict('Seule une fenêtre planifiée ou active peut être modifiée.', 'MAINTENANCE_NOT_EDITABLE');
      }
      const title = input.title === undefined ? before.title : texte(input.title, 160);
      const message = input.message === undefined ? before.message : texte(input.message, 2000);
      const startsAt = input.startsAt === undefined && input.starts_at === undefined
        ? new Date(before.starts_at).toISOString() : dateValide(input.startsAt ?? input.starts_at, 'début');
      const endsAt = input.endsAt === undefined && input.ends_at === undefined
        ? new Date(before.ends_at).toISOString() : dateValide(input.endsAt ?? input.ends_at, 'fin');
      if (title.length < 3 || message.length < 5) throw badRequest('Vérifiez le titre et le message de la maintenance.', 'MAINTENANCE_FIELDS');
      if (new Date(endsAt) <= new Date(startsAt)) throw badRequest('La fin doit être postérieure au début.', 'MAINTENANCE_RANGE');
      let targets = null;
      if (input.targets !== undefined) targets = await normaliserCibles(input.targets, db);
      if ((input.blocking ?? before.blocking) && (targets || (await lire(windowId, db)).targets).some(t => t.type === 'function')) {
        throw badRequest('Choisissez un rôle, un établissement ou tout le monde pour un blocage.', 'MAINTENANCE_BLOCKING_TARGET');
      }
      await db.query(
        `UPDATE maintenance_windows SET title=$2,message=$3,starts_at=$4::timestamptz,ends_at=$5::timestamptz,blocking=$6,panel=$7,updated_at=now()
          WHERE id=$1`, [windowId, title, message, startsAt, endsAt, input.blocking === undefined ? before.blocking : input.blocking === true, input.panel === undefined ? before.panel : panneau(input.panel)]);
      if (targets) {
        await db.query('DELETE FROM maintenance_targets WHERE window_id=$1', [windowId]);
        for (const target of targets) await db.query(
          `INSERT INTO maintenance_targets (window_id,target_type,target_value) VALUES ($1,$2,$3)`,
          [windowId, target.type, target.value]);
      }
      await journaliser(db, { actor, action: 'maintenance.updated', entityId: windowId,
        summary: `Maintenance « ${before.title} » modifiée.`, before,
        after: { title,message,startsAt,endsAt,targets }, requestId });
      return lire(windowId, db);
    });
  }

  async function terminer(windowId, status, { actor, requestId = '' } = {}) {
    if (!['completed', 'cancelled'].includes(status)) throw badRequest('État terminal invalide.', 'MAINTENANCE_STATUS');
    if (!idValide(windowId)) throw badRequest('Identifiant de maintenance invalide.', 'MAINTENANCE_ID');
    return withTransaction(pool, async (db) => {
      const before = (await db.query(
        `SELECT id,title,status FROM maintenance_windows WHERE id=$1 FOR UPDATE`, [windowId])).rows[0];
      if (!before) throw notFound('Fenêtre de maintenance introuvable.', 'MAINTENANCE_NOT_FOUND');
      if (before.status === status) return lire(windowId, db);
      if (['completed','cancelled'].includes(before.status)) {
        throw conflict('Cette fenêtre de maintenance est déjà terminée ou annulée.', 'MAINTENANCE_TERMINAL');
      }
      await db.query('UPDATE maintenance_windows SET status=$2,updated_at=now() WHERE id=$1', [windowId,status]);
      await journaliser(db, { actor, action: `maintenance.${status}`, entityId: windowId,
        summary: `Maintenance « ${before.title} » ${status === 'cancelled' ? 'annulée' : 'terminée'}.`,
        before: { status: before.status }, after: { status }, requestId });
      return lire(windowId, db);
    });
  }

  async function ajouterExemption(windowId, { userId, reason = '' } = {}, { actor, requestId = '' } = {}) {
    if (!idValide(windowId) || !idValide(userId)) throw badRequest('Identifiant de fenêtre ou de compte invalide.', 'MAINTENANCE_EXEMPTION_ID');
    const motif = texte(reason, 500);
    return withTransaction(pool, async (db) => {
      const window = (await db.query('SELECT id,title,status FROM maintenance_windows WHERE id=$1 FOR UPDATE', [windowId])).rows[0];
      if (!window) throw notFound('Fenêtre de maintenance introuvable.', 'MAINTENANCE_NOT_FOUND');
      if (['completed','cancelled'].includes(window.status)) throw conflict('Une fenêtre terminée ne peut plus recevoir d’exemption.', 'MAINTENANCE_TERMINAL');
      const user = (await db.query(
        `SELECT id,display_name FROM users WHERE id=$1 AND deleted_at IS NULL`, [userId])).rows[0];
      if (!user) throw notFound('Compte à exempter introuvable.', 'MAINTENANCE_USER_NOT_FOUND');
      const previous = (await db.query(
        `SELECT reason FROM maintenance_exemptions WHERE window_id=$1 AND user_id=$2`, [windowId,userId])).rows[0] || null;
      await db.query(
        `INSERT INTO maintenance_exemptions (window_id,user_id,created_by,reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT (window_id,user_id) DO UPDATE SET reason=EXCLUDED.reason,created_by=EXCLUDED.created_by`,
        [windowId,userId,actor?.userId || null,motif]);
      await journaliser(db, { actor, action: 'maintenance.exemption_added', entityId: windowId,
        summary: `${user.display_name} exempté de la maintenance « ${window.title} ».`,
        before: previous ? { userId, reason: previous.reason } : null,
        after: { userId, reason: motif }, requestId });
      return lire(windowId, db);
    });
  }

  async function retirerExemption(windowId, userId, { actor, requestId = '' } = {}) {
    if (!idValide(windowId) || !idValide(userId)) throw badRequest('Identifiant de fenêtre ou de compte invalide.', 'MAINTENANCE_EXEMPTION_ID');
    return withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `DELETE FROM maintenance_exemptions WHERE window_id=$1 AND user_id=$2 RETURNING user_id`, [windowId,userId]);
      if (!rows.length) throw notFound('Exemption introuvable.', 'MAINTENANCE_EXEMPTION_NOT_FOUND');
      await journaliser(db, { actor, action: 'maintenance.exemption_removed', entityId: windowId,
        summary: 'Exemption de maintenance retirée.', before: { userId }, after: { userId, removed: true }, requestId });
      return lire(windowId, db);
    });
  }

  async function pourRequete({ userId = null, roles = [], venueId = null, functions = [], blockingOnly = false } = {}) {
    const venue = venueId && idValide(venueId) ? venueId : null;
    const user = userId && idValide(userId) ? userId : null;
    const roleList = Array.isArray(roles) ? roles.map(String) : [];
    const functionList = Array.isArray(functions) ? functions.filter((f) => Object.hasOwn(FUNCTIONS,f)) : [];
    const { rows } = await pool.query(
      `SELECT w.id,w.title,w.message,w.panel,w.blocking,w.starts_at,w.ends_at,t.target_type,t.target_value
         FROM maintenance_windows w JOIN maintenance_targets t ON t.window_id=w.id
        WHERE w.status IN ('scheduled','active') AND w.starts_at<=now() AND w.ends_at>now()
          AND (NOT $5::boolean OR w.blocking)
          AND (t.target_type='all'
            OR (t.target_type='venue' AND $3::text IS NOT NULL AND t.target_value=$3)
            OR (t.target_type='role' AND t.target_value=ANY($2::text[]))
            OR (t.target_type='function' AND t.target_value=ANY($4::text[])))
          AND NOT EXISTS (SELECT 1 FROM maintenance_exemptions e WHERE e.window_id=w.id AND e.user_id=$1::uuid)
        ORDER BY w.blocking DESC,w.starts_at,w.created_at LIMIT 1`, [user, roleList, venue, functionList, blockingOnly]);
    return rows[0] || null;
  }

  return { lister, options, lire, creer, modifier, terminer, ajouterExemption, retirerExemption, pourRequete, FUNCTIONS };
}

module.exports = { createMaintenanceService, FUNCTIONS };
