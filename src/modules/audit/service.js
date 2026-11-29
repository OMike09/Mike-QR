'use strict';

// Journal d'audit : une ligne par action sensible, jamais modifiable (trigger en base).

function createAuditService({ pool, sessions }) {
  const sha256 = sessions.sha256;

  async function record({ actor, venueId = null, action, entityType = '', entityId = '', summary = '', before = null, after = null, ip = '', requestId = '' }) {
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, venue_id, action, entity_type, entity_id, summary, before_data, after_data, ip_hash, request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [actor?.userId || null, actor?.displayName || 'système', (actor?.roles || []).join(',') || '', venueId,
       action, entityType, String(entityId || ''), summary,
       before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null,
       ip ? sha256(ip) : null, requestId]);
  }

  async function list({ venueId = null, actorId = null, limit = 100, offset = 0 } = {}) {
    const { rows } = await pool.query(
      `SELECT id, occurred_at, actor_label, actor_role, venue_id, action, entity_type, entity_id, summary
         FROM audit_log
        WHERE ($1::uuid IS NULL OR venue_id = $1) AND ($2::uuid IS NULL OR actor_id = $2)
        ORDER BY occurred_at DESC LIMIT $3 OFFSET $4`, [venueId, actorId, Math.min(500, limit), offset]);
    return rows;
  }

  return { record, list };
}

module.exports = { createAuditService };
