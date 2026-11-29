'use strict';

// QR codes de table. Le contenu du QR ne contient AUCUNE donnée personnelle ni identifiant
// technique : uniquement un code public opaque (ex. « bq7f2k9m ») résolu côté serveur.
// Un seul QR actif par table (index unique partiel en base).

const crypto = require('crypto');
const { badRequest, conflict, notFound } = require('../../http/http');

const ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789'; // sans caractères ambigus (l, 1, 0, o)

function createQrService({ pool, config }) {
  const publicCode = (length = 10) => {
    const bytes = crypto.randomBytes(length);
    return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
  };

  const publicUrl = (code) => `${config.publicBaseUrl.replace(/\/$/, '')}/q/${code}`;

  async function list(venueId) {
    const { rows } = await pool.query(
      `SELECT q.id, q.public_code, q.kind, q.label, q.is_active, q.scan_count, q.last_scan_at, q.created_at,
              sp.label AS table_label, sp.number AS table_number
         FROM qr_codes q LEFT JOIN service_points sp ON sp.id = q.service_point_id
        WHERE q.venue_id = $1 AND q.deleted_at IS NULL ORDER BY sp.number NULLS LAST`, [venueId]);
    return rows.map((row) => ({ ...row, url: publicUrl(row.public_code) }));
  }

  /** Un QR par table : si un QR actif existe déjà, on le renvoie au lieu d'en créer un second. */
  async function createForTable(venueId, tableId, input = {}) {
    const { rows: table } = await pool.query(
      `SELECT id, label, number FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL`, [tableId, venueId]);
    if (!table.length) throw notFound('Table introuvable dans cet établissement.');
    const { rows: existing } = await pool.query(
      `SELECT id, public_code FROM qr_codes WHERE venue_id = $1 AND service_point_id = $2 AND is_active AND deleted_at IS NULL`,
      [venueId, tableId]);
    if (existing.length && !input.rotate) {
      return { ...existing[0], url: publicUrl(existing[0].public_code), created: false };
    }
    if (existing.length && input.rotate) {
      // Rotation : l'ancien QR est désactivé (jamais supprimé, pour l'historique des scans).
      await pool.query('UPDATE qr_codes SET is_active = false, updated_at = now() WHERE id = $1', [existing[0].id]);
    }
    try {
      const { rows } = await pool.query(
        `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label)
         VALUES ($1,$2,$3,'table',$4) RETURNING id, public_code, label, is_active, created_at`,
        [venueId, tableId, publicCode(), String(input.label || table[0].label).slice(0, 80)]);
      return { ...rows[0], url: publicUrl(rows[0].public_code), created: true };
    } catch (error) {
      if (error.code === '23505') throw conflict('Un QR actif existe déjà pour cette table.', 'QR_ALREADY_EXISTS');
      throw error;
    }
  }

  /** Résolution publique : c'est le seul point d'entrée anonyme du système. */
  async function resolve(code) {
    const { rows } = await pool.query(
      `SELECT q.id, q.venue_id, q.service_point_id, q.is_active, v.name AS venue_name, v.slug, v.ordering_enabled,
              sp.label AS table_label, sp.number AS table_number
         FROM qr_codes q JOIN venues v ON v.id = q.venue_id
         LEFT JOIN service_points sp ON sp.id = q.service_point_id
        WHERE q.public_code = $1 AND q.deleted_at IS NULL AND v.deleted_at IS NULL`, [String(code || '')]);
    if (!rows.length) throw notFound('Ce QR code n’existe pas ou a été retiré.');
    if (!rows[0].is_active) throw notFound('Ce QR code a été remplacé. Demandez le nouveau à l’établissement.');
    await pool.query('UPDATE qr_codes SET scan_count = scan_count + 1, last_scan_at = now() WHERE id = $1', [rows[0].id]);
    return rows[0];
  }

  return { list, createForTable, resolve, publicUrl };
}

module.exports = { createQrService };
