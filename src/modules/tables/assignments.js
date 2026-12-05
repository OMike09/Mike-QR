'use strict';

// Attribution durable table ↔ serveur. L'historique est conservé en clôturant les anciennes
// lignes; aucune attribution n'est effacée. Le verrou sur la table et l'index unique protègent
// aussi les modifications concurrentes.
const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

function createTableAssignmentService({ pool }) {
  async function serveurs(venueId) {
    const { rows } = await pool.query(
      `SELECT vm.user_id AS id,u.display_name,vm.role_code,vm.employee_code
         FROM venue_members vm JOIN users u ON u.id=vm.user_id
        WHERE vm.venue_id=$1 AND vm.status='active' AND u.status='active' AND u.deleted_at IS NULL
          AND vm.role_code IN ('waiter','waitress')
        ORDER BY u.display_name`, [venueId]);
    return rows;
  }

  async function historique(venueId, tableId) {
    const { rows: table } = await pool.query(
      `SELECT id FROM service_points WHERE id=$1 AND venue_id=$2 AND kind='table' AND deleted_at IS NULL`, [tableId, venueId]);
    if (!table.length) throw notFound('Table introuvable dans cet établissement.', 'TABLE_NOT_FOUND');
    const { rows } = await pool.query(
      `SELECT a.id,a.user_id,u.display_name,vm.role_code,vm.employee_code,a.assigned_by,
              actor.display_name AS assigned_by_name,a.started_at,a.ended_at,a.note
         FROM table_assignments a JOIN users u ON u.id=a.user_id
         LEFT JOIN users actor ON actor.id=a.assigned_by
         LEFT JOIN venue_members vm ON vm.venue_id=a.venue_id AND vm.user_id=a.user_id
        WHERE a.venue_id=$1 AND a.service_point_id=$2
        ORDER BY a.started_at DESC LIMIT 100`, [venueId, tableId]);
    return rows;
  }

  async function assigner(venueId, tableId, userId, { actorId, actorLabel = '', note = '', shared = false } = {}) {
    if (!userId) throw badRequest('Choisissez un serveur ou une serveuse.', 'TABLE_ASSIGNMENT_USER');
    return withTransaction(pool, async (client) => {
      const { rows: tables } = await client.query(
        `SELECT id,is_active FROM service_points
          WHERE id=$1 AND venue_id=$2 AND kind='table' AND deleted_at IS NULL FOR UPDATE`, [tableId, venueId]);
      if (!tables.length) throw notFound('Table introuvable dans cet établissement.', 'TABLE_NOT_FOUND');
      if (!tables[0].is_active) throw conflict('Une table désactivée ne peut pas recevoir de serveur.', 'TABLE_DISABLED');
      const { rows: users } = await client.query(
        `SELECT vm.role_code FROM venue_members vm JOIN users u ON u.id=vm.user_id
          WHERE vm.venue_id=$1 AND vm.user_id=$2 AND vm.status='active' AND u.status='active'
            AND u.deleted_at IS NULL AND vm.role_code IN ('waiter','waitress') FOR UPDATE OF vm,u`, [venueId, userId]);
      if (!users.length) throw notFound('Ce compte n’est pas un serveur actif de cet établissement.', 'ASSIGNEE_NOT_FOUND');
      const { rows: current } = await client.query(
        `SELECT id,user_id FROM table_assignments WHERE service_point_id=$1 AND ended_at IS NULL FOR UPDATE`, [tableId]);
      const same = current.find(a => a.user_id === userId);
      if (!shared && current.length) await client.query(
        'UPDATE table_assignments SET ended_at=now() WHERE service_point_id=$1 AND ended_at IS NULL AND user_id<>$2', [tableId,userId]);
      if (same) {
        if (!shared && current.length>1) await client.query(
          `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,target_user_id,summary)
           VALUES ($1,$2,$3,'table.assignment_exclusive','service_point',$4,$5,'Attribution partagée remplacée par une attribution exclusive.')`,[venueId,actorId||null,actorLabel,tableId,userId]);
        return same;
      }
      const { rows } = await client.query(
        `INSERT INTO table_assignments (venue_id,service_point_id,user_id,assigned_by,note)
         VALUES ($1,$2,$3,$4,$5) RETURNING id,venue_id,service_point_id,user_id,assigned_by,started_at,ended_at,note`,
        [venueId, tableId, userId, actorId || null, String(note).trim().slice(0,300)]);
      await client.query(
        `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,target_user_id,summary)
         VALUES ($1::uuid,$2::uuid,$3,'table.assigned','service_point',$4,$5::uuid,$6)`,
        [venueId, actorId || null, actorLabel, String(tableId), userId,
          `Table ${tableId} attribuée au serveur ${userId}.`]);
      return rows[0];
    });
  }

  async function retirer(venueId, tableId, { actorId, actorLabel = '', note = '' } = {}) {
    return withTransaction(pool, async (client) => {
      const { rows: tables } = await client.query(
        `SELECT id FROM service_points WHERE id=$1 AND venue_id=$2 AND kind='table' AND deleted_at IS NULL FOR UPDATE`,
        [tableId, venueId]);
      if (!tables.length) throw notFound('Table introuvable dans cet établissement.', 'TABLE_NOT_FOUND');
      const { rows } = await client.query(
        `UPDATE table_assignments SET ended_at=now(),note=CASE WHEN $3='' THEN note ELSE $3 END
          WHERE service_point_id=$1 AND venue_id=$2 AND ended_at IS NULL
          RETURNING id,user_id`, [tableId, venueId, String(note).trim().slice(0,300)]);
      if (!rows.length) return { assigned: false };
      await client.query(
        `INSERT INTO audit_log (venue_id,actor_id,actor_label,action,entity_type,entity_id,target_user_id,summary)
         VALUES ($1::uuid,$2::uuid,$3,'table.assignment_removed','service_point',$4,$5::uuid,$6)`,
        [venueId, actorId || null, actorLabel, String(tableId), rows[0].user_id, `Attribution retirée de la table ${tableId}.`]);
      return { assigned: false, endedAt: new Date().toISOString(), userId: rows[0].user_id };
    });
  }

  return { serveurs, historique, assigner, retirer };
}

module.exports = { createTableAssignmentService };
