'use strict';

// QR codes de table. Le contenu du QR ne contient AUCUNE donnée personnelle ni identifiant
// technique : uniquement un code public opaque (ex. « bq7f2k9m ») résolu côté serveur.
// Un seul QR actif par table (index unique partiel en base).

const crypto = require('crypto');
const { badRequest, conflict, notFound } = require('../../http/http');

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // sans caractères ambigus (l, i, 0, o, 1)

function createQrService({ pool, config }) {
  const publicCode = (length = 10) => {
    const bytes = crypto.randomBytes(length);
    return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
  };

  const publicUrl = (code) => `${config.publicBaseUrl.replace(/\/$/, '')}/q/${code}`;

  async function list(venueId) {
    const { rows } = await pool.query(
      `SELECT q.id, q.public_code, q.kind, q.label, q.service_point_id, q.is_active, q.blocked_at, q.scan_count, q.last_scan_at, q.created_at,
              sp.label AS table_label, sp.number AS table_number
         FROM qr_codes q LEFT JOIN service_points sp ON sp.id = q.service_point_id
        WHERE q.venue_id = $1 AND q.deleted_at IS NULL ORDER BY sp.number NULLS LAST`, [venueId]);
    return rows.map((row) => ({ ...row, url: publicUrl(row.public_code) }));
  }

  /** Un QR par table : si un QR actif existe déjà, on le renvoie au lieu d'en créer un second. */
  async function createForTable(venueId, tableId, input = {}, { actorId = null } = {}) {
    const { rows: table } = await pool.query(
      `SELECT id, label, number FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL`, [tableId, venueId]);
    if (!table.length) throw notFound('Table introuvable dans cet établissement.');
    const { rows: existing } = await pool.query(
      `SELECT id, public_code, is_active, blocked_at FROM qr_codes WHERE venue_id = $1 AND service_point_id = $2 AND (is_active OR blocked_at IS NOT NULL) AND deleted_at IS NULL ORDER BY is_active DESC,version DESC LIMIT 1`,
      [venueId, tableId]);
    if (existing.length && !input.rotate) {
      return { ...existing[0], url: publicUrl(existing[0].public_code), created: false };
    }
    const { rows: versions } = await pool.query(
      'SELECT COALESCE(max(version), 0)::int AS v FROM qr_codes WHERE service_point_id = $1', [tableId]);
    const version = versions[0].v;
    if (existing.length && input.rotate) {
      // Rotation : l'ancien QR est désactivé (jamais supprimé, pour l'historique des scans).
      // Son code public n'est plus résolu : le lien déjà imprimé cesse immédiatement de fonctionner.
      await pool.query(
        `UPDATE qr_codes SET is_active = false, blocked_at=NULL, rotated_at = now(), rotated_by = $2, updated_at = now()
          WHERE id = $1`, [existing[0].id, actorId]);
    }
    try {
      const { rows } = await pool.query(
        `INSERT INTO qr_codes (venue_id, service_point_id, public_code, kind, label, version)
         VALUES ($1,$2,$3,'table',$4,$5)
         RETURNING id, public_code, label, is_active, created_at, version`,
        [venueId, tableId, publicCode(), String(input.label || table[0].label).slice(0, 80), version + 1]);
      return { ...rows[0], url: publicUrl(rows[0].public_code), created: true };
    } catch (error) {
      if (error.code === '23505') throw conflict('Un QR actif existe déjà pour cette table.', 'QR_ALREADY_EXISTS');
      throw error;
    }
  }

  /**
   * Résolution publique : seul point d'entrée anonyme du système.
   * `visitorKey` identifie la session de visite (cookie) : recharger la page ne crée pas un
   * nouveau scan, l'index unique partiel s'en charge en base.
   * Renvoie aussi les annonces actives adressées à l'établissement.
   */
  async function resolve(code, visitorKey = null, { compter = true } = {}) {
    const { rows } = await pool.query(
      `SELECT q.id, q.kind, q.venue_id, q.service_point_id, q.is_active, v.name AS venue_name, v.venue_type, v.slug, v.ordering_enabled, v.hotel_directory_only,
              sp.label AS table_label, sp.number AS table_number, sp.is_active AS table_active,
              sp.deleted_at AS table_deleted_at, v.logo_url, v.cover_url, v.cover_signature, v.theme, v.status AS venue_status,
              v.deleted_at AS venue_deleted_at
         FROM qr_codes q JOIN venues v ON v.id = q.venue_id
         LEFT JOIN service_points sp ON sp.id = q.service_point_id
        WHERE q.public_code = $1 AND q.deleted_at IS NULL AND v.deleted_at IS NULL`, [String(code || '')]);
    if (!rows.length) throw notFound('Ce QR code n’existe pas ou a été retiré.');
    if (!rows[0].is_active) throw notFound('Ce QR code a été remplacé. Demandez le nouveau à l’établissement.');
    const qr = rows[0];
    // QR d'une table désactivée ou archivée : le lien ne donne plus accès au menu.
    if (qr.service_point_id && (!qr.table_active || qr.table_deleted_at)) {
      throw notFound('Cette table est désactivée. Demandez le personnel de l’établissement.');
    }
    if (!compter) return { ...qr, nouveauScan: false };
    return compterScan(qr,visitorKey);
  }
  async function compterScan(qr,visitorKey){
    // Un scan = une ouverture de menu par visiteur. Un rechargement ne recompte pas.
    // Deux mesures distinctes, écrites dans la même table :
    //   • scan BRUT : une ligne à chaque ouverture (rechargements compris) ;
    //   • session UNIQUE : une seule ligne par visiteur et par QR (index unique partiel en base).
    // Le compteur `scan_count` du QR suit les sessions uniques : c'est le chiffre affiché.
    let nouveauScan = false;
    try {
      const { rowCount } = await pool.query(
        `INSERT INTO qr_scans (qr_code_id, venue_id, visitor_key, scan_kind) VALUES ($1,$2,$3,'unique')
         ON CONFLICT (qr_code_id, visitor_key) WHERE visitor_key IS NOT NULL AND is_repeat = false DO NOTHING`,
        [qr.id, qr.venue_id, visitorKey]);
      nouveauScan = rowCount > 0;
    } catch (error) {
      if (error.code !== '42P10' && error.code !== '23505') throw error; // index absent : on n'échoue pas un scan
    }
    // Rechargement d'une même visite : ligne marquée « repeat », jamais recomptée.
    // (Pas de ligne supplémentaire pour un scan unique : le total des lignes = les scans bruts.)
    if (!nouveauScan) {
      await pool.query('INSERT INTO qr_scans (qr_code_id, venue_id, visitor_key, scan_kind, is_repeat) VALUES ($1,$2,NULL,$3,true)',
        [qr.id, qr.venue_id, 'repeat']).catch(() => {});
    }
    if (nouveauScan) {
      await pool.query('UPDATE qr_codes SET scan_count = scan_count + 1, last_scan_at = now() WHERE id = $1', [qr.id]);
    }
    return { ...qr, nouveauScan };
  }

  /** Annonces visibles par les clients d'un établissement (publiées et non expirées). */
  async function announcementsForVenue(venueId) {
    const { rows } = await pool.query(
      `SELECT a.id, a.title, a.body, a.image_url, a.video_url, a.link_url, a.cta_label,
              a.content_format, a.published_at, a.expires_at
         FROM announcements a LEFT JOIN announcement_campaigns c ON c.id=a.campaign_id
        WHERE a.status='published' AND a.published_at <= now()
          AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (a.campaign_id IS NULL OR c.status='active')
          AND (a.audience='merchants'
               OR EXISTS (SELECT 1 FROM announcement_venues av
                            WHERE av.announcement_id=a.id AND av.venue_id=$1 AND av.removed_at IS NULL))
        ORDER BY a.published_at DESC NULLS LAST LIMIT 20`, [venueId]);
    return rows;
  }

  return { compterScan, list, createForTable, resolve, announcementsForVenue, publicUrl };
}

module.exports = { createQrService };
