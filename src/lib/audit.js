'use strict';

const crypto = require('crypto');
const { query } = require('../db/pool');

async function logAudit({
  client = null,
  venueId = null,
  actor = null,
  action,
  entityType = null,
  entityId = null,
  summary,
  details = {},
}) {
  const runner = client || { query };
  const id = `aud-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  await runner.query(
    `INSERT INTO audit_logs (id, venue_id, actor_user_id, actor_label, actor_role, action, entity_type, entity_id, summary, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
    [
      id,
      venueId ? String(venueId) : null,
      actor?.id ? String(actor.id) : null,
      actor?.display_name || actor?.displayName || 'Système',
      actor?.role || 'system',
      String(action || 'event'),
      entityType ? String(entityType) : null,
      entityId ? String(entityId) : null,
      String(summary || action || 'Opération enregistrée'),
      JSON.stringify(details || {}),
    ]
  );
  return id;
}

module.exports = { logAudit };
