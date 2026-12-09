'use strict';

// Répertoire des QR codes de la plateforme (vue administration).
// Mesures affichées, définitions exactes :
//   • scans bruts       : toutes les ouvertures enregistrées (y compris rechargements comptés avant
//                         la phase 2) ;
//   • visiteurs uniques : ouvertures par visiteur distinct (index unique sur qr_code + visiteur) ;
//   • taux              : visiteurs uniques / scans bruts.
// Les établissements sont classés sur les visiteurs uniques, pas sur les scans bruts.

const {lieux,portefeuille}=require('./merchant-scope');

function createQrDirectory({ pool }) {
  async function list({ venueId = null, status = 'all', search = '', limit = 100, offset = 0,responsable=null } = {}) {
    const { rows } = await pool.query(
      `SELECT q.id, q.public_code, q.kind, q.label, q.is_active, q.scan_count, q.last_scan_at, q.created_at,
              v.id AS venue_id, v.name AS venue_name, v.city,
              u.id AS owner_id, u.display_name AS owner_name,
              (SELECT count(*)::int FROM qr_scans s WHERE s.qr_code_id = q.id AND NOT s.is_repeat) AS unique_visitors,
              (SELECT count(*)::int FROM qr_scans s WHERE s.qr_code_id = q.id) AS raw_scans
         FROM qr_codes q
         JOIN venues v ON v.id = q.venue_id
         JOIN users u ON u.id = v.owner_id
        WHERE q.deleted_at IS NULL AND v.deleted_at IS NULL AND ($6::uuid IS NULL OR ${portefeuille('u','$6')})
          AND ($1::uuid IS NULL OR q.venue_id = $1)
          AND ($2 = 'all' OR ($2 = 'active') = q.is_active)
          AND ($3 = '' OR q.public_code ILIKE '%' || $3 || '%' OR q.label ILIKE '%' || $3 || '%' OR v.name ILIKE '%' || $3 || '%')
        ORDER BY q.created_at DESC LIMIT $4 OFFSET $5`,
      [venueId, status, search.trim(), Math.min(500, Number(limit) || 100), Math.max(0, Number(offset) || 0),responsable]);

    const { rows: totaux } = await pool.query(
      `SELECT count(*)::int AS qr_total,
              count(*) FILTER (WHERE is_active)::int AS qr_actifs,
              COALESCE(sum(scan_count),0)::int AS scans_bruts,
              (SELECT count(*)::int FROM qr_scans s WHERE ${lieux('s.venue_id','$1')}) AS scans_enregistres,
              (SELECT count(*)::int FROM qr_scans s WHERE NOT is_repeat AND ${lieux('s.venue_id','$1')}) AS visiteurs_uniques
         FROM qr_codes q
        WHERE q.deleted_at IS NULL
          AND ${lieux('q.venue_id','$1')} AND EXISTS (SELECT 1 FROM venues v WHERE v.id = q.venue_id AND v.deleted_at IS NULL)`,[responsable]);

    const { rows: classement } = await pool.query(
      `SELECT v.id, v.name, v.city, u.display_name AS owner_name,
              count(s.id) FILTER (WHERE NOT s.is_repeat)::int AS visiteurs_uniques,
              count(s.id)::int AS scans_bruts,
              (SELECT count(*)::int FROM qr_codes q WHERE q.venue_id = v.id AND q.is_active AND q.deleted_at IS NULL) AS qr_actifs
         FROM venues v
         JOIN users u ON u.id = v.owner_id
         LEFT JOIN qr_scans s ON s.venue_id = v.id
        WHERE v.deleted_at IS NULL AND ($1::uuid IS NULL OR ${portefeuille('u','$1')})
        GROUP BY v.id, u.display_name
        ORDER BY visiteurs_uniques DESC, scans_bruts DESC LIMIT 10`,[responsable]);

    const { rows: etablissements } = await pool.query(
      `SELECT v.id,v.name FROM venues v WHERE v.deleted_at IS NULL AND ${lieux('v.id','$1')} ORDER BY v.name`,[responsable]);
    return { data: rows, totals: totaux[0], ranking: classement, venues: etablissements };
  }

  return { list };
}

module.exports = { createQrDirectory };
