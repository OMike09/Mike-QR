'use strict';

// Tables (points de service). Le NUMÉRO est calculé par la base : le client ne l'envoie jamais.
// Une seule occupation ouverte par table, garantie par un index unique partiel : deux serveuses
// qui cliquent « occuper » en même temps ne peuvent pas créer deux occupations.

const crypto = require('crypto');
const { conflict, notFound, badRequest } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

function createTableService({ pool }) {
  async function list(venueId) {
    const { rows } = await pool.query(
      `SELECT sp.id, sp.kind, sp.label, sp.number, sp.seats, sp.zone, sp.is_active,
              o.id AS open_occupation_id, o.opened_at, o.guest_count
         FROM service_points sp
         LEFT JOIN table_occupations o ON o.service_point_id = sp.id AND o.closed_at IS NULL
        WHERE sp.venue_id = $1 AND sp.deleted_at IS NULL
        ORDER BY sp.number NULLS LAST, sp.label`, [venueId]);
    return rows;
  }

  /** Création : le numéro suit le dernier numéro utilisé, dans une transaction verrouillée. */
  async function create(venueId, input = {}) {
    return withTransaction(pool, async (client) => {
      // Verrou par établissement, calculé localement (aucune conversion de type côté PostgreSQL).
      const lockKey = BigInt('0x' + crypto.createHash('sha1').update(`tables:${venueId}`).digest('hex').slice(0, 15)).toString();
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockKey]);
      const { rows: last } = await client.query(
        `SELECT COALESCE(MAX(number), 0) + 1 AS next FROM service_points WHERE venue_id = $1`, [venueId]);
      const number = last[0].next;
      const label = String(input.label || `Table ${number}`).slice(0, 80);
      const { rows } = await client.query(
        `INSERT INTO service_points (venue_id, kind, label, number, seats, zone)
         VALUES ($1,'table',$2,$3,$4,$5) RETURNING id, kind, label, number, seats, zone, is_active`,
        [venueId, label, number, Number(input.seats || 4), String(input.zone || '').slice(0, 80)]);
      return rows[0];
    });
  }

  async function occupy(venueId, tableId, { openedBy, guestCount = null, orderId = null }) {
    return withTransaction(pool, async (client) => {
      const { rows: table } = await client.query(
        `SELECT id, label, number FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL`, [tableId, venueId]);
      if (!table.length) throw notFound('Table introuvable dans cet établissement.');
      try {
        const { rows } = await client.query(
          `INSERT INTO table_occupations (venue_id, service_point_id, opened_by, guest_count)
           VALUES ($1,$2,$3,$4) RETURNING id, opened_at`, [venueId, tableId, openedBy, guestCount]);
        // Journalisation DANS la transaction : pas d'occupation sans trace.
        await client.query(
          `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
           VALUES ($1,$2,'table.occupied','service_point',$3,$4)`,
          [venueId, openedBy, tableId, `${table[0].label} occupée.`]);
        return { ...rows[0], table: table[0] };
      } catch (error) {
        if (error.code === '23505') throw conflict(`${table[0].label} est déjà occupée.`, 'TABLE_ALREADY_OCCUPIED');
        throw error;
      }
    });
  }

  async function release(venueId, tableId, { closedBy, reason = 'service_termine' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE table_occupations SET closed_at = now(), closed_by = $3, close_reason = $4
          WHERE venue_id = $1 AND service_point_id = $2 AND closed_at IS NULL
          RETURNING id, opened_at, closed_at`, [venueId, tableId, closedBy, String(reason).slice(0, 120)]);
      if (!rows.length) throw badRequest('Cette table n’est pas occupée.', 'TABLE_NOT_OCCUPIED');
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'table.released','service_point',$3,'Table libérée.')`, [venueId, closedBy, tableId]);
      return rows[0];
    });
  }

  return { list, create, occupy, release };
}

module.exports = { createTableService };
