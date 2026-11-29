'use strict';

// Annonces : brouillon → publiée → archivée. Ciblage : tous les commerçants, tous les
// gestionnaires, ou une liste d'établissements. Suivi de lecture par utilisateur.

const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const AUDIENCES = new Set(['merchants', 'managers', 'selected_venues']);
const STATUTS = new Set(['draft', 'published', 'archived']);

function createAnnouncementService({ pool }) {
  async function list({ status = 'all', search = '' } = {}) {
    const { rows } = await pool.query(
      `SELECT a.id, a.title, a.body, a.image_url, a.audience, a.status, a.published_at, a.expires_at,
              a.created_at, u.display_name AS author,
              (SELECT count(*)::int FROM announcement_venues av WHERE av.announcement_id = a.id) AS venue_count,
              (SELECT count(*)::int FROM announcement_reads ar WHERE ar.announcement_id = a.id) AS read_count,
              (a.expires_at IS NOT NULL AND a.expires_at <= now()) AS expired
         FROM announcements a LEFT JOIN users u ON u.id = a.created_by
        WHERE ($1 = 'all' OR a.status = $1)
          AND ($2 = '' OR a.title ILIKE '%' || $2 || '%' OR a.body ILIKE '%' || $2 || '%')
        ORDER BY a.created_at DESC LIMIT 100`, [status, search.trim()]);
    return rows;
  }

  async function detail(id) {
    const { rows } = await pool.query(
      `SELECT a.*, u.display_name AS author FROM announcements a LEFT JOIN users u ON u.id = a.created_by WHERE a.id = $1`, [id]);
    if (!rows.length) throw notFound('Annonce introuvable.');
    const venues = (await pool.query(
      `SELECT v.id, v.name FROM announcement_venues av JOIN venues v ON v.id = av.venue_id WHERE av.announcement_id = $1`, [id])).rows;
    const lecteurs = (await pool.query(
      `SELECT u.display_name, ar.read_at FROM announcement_reads ar JOIN users u ON u.id = ar.user_id
        WHERE ar.announcement_id = $1 ORDER BY ar.read_at DESC LIMIT 100`, [id])).rows;
    // Portée réelle : nombre de destinataires visés, pour interpréter le taux de lecture.
    const cible = rows[0].audience === 'managers'
      ? Number((await pool.query(`SELECT count(*)::int AS n FROM user_roles WHERE role_code = 'platform_manager'`)).rows[0].n)
      : rows[0].audience === 'merchants'
        ? Number((await pool.query(`SELECT count(*)::int AS n FROM user_roles WHERE role_code = 'merchant'`)).rows[0].n)
        : venues.length;
    return { ...rows[0], venues, readers: lecteurs, audience_size: cible };
  }

  async function save({ id = null, fields, actor, requestId = '' }) {
    // PATCH partiel : un champ absent conserve sa valeur actuelle. Sans cette fusion, changer
    // seulement le statut d'une annonce existante échouait faute de titre.
    let existante = null;
    if (id) {
      const { rows } = await pool.query('SELECT * FROM announcements WHERE id = $1', [id]);
      if (!rows.length) throw notFound('Annonce introuvable.');
      existante = rows[0];
    }
    const titre = String((fields?.title ?? existante?.title ?? '')).trim();
    const corps = String((fields?.body ?? existante?.body ?? '')).trim();
    if (titre.length < 3) throw badRequest('Le titre est obligatoire (3 caractères minimum).');
    if (corps.length < 3) throw badRequest('Le contenu est obligatoire.');
    const audience = fields?.audience || existante?.audience || 'merchants';
    if (!AUDIENCES.has(audience)) throw badRequest('Public concerné invalide.');
    const status = fields?.status || existante?.status || 'draft';
    if (!STATUTS.has(status)) throw badRequest('Statut invalide.');
    const imageUrl = String(fields?.imageUrl ?? existante?.image_url ?? '').trim();
    if (imageUrl && !/^(https:\/\/|\/)/.test(imageUrl)) throw badRequest('L’image doit être une URL https ou un chemin local.');
    // `published_at` est conservé une fois posé : repasser en brouillon ne l'efface pas.
    const publishedAt = status === 'published'
      ? (fields?.publishedAt || existante?.published_at || new Date().toISOString())
      : (existante?.published_at || null);
    const expiresAt = fields?.expiresAt ?? existante?.expires_at ?? null;
    if (expiresAt && publishedAt && new Date(expiresAt) <= new Date(publishedAt)) {
      throw badRequest('La date d’expiration doit être postérieure à la publication.');
    }
    const venues = Array.isArray(fields?.venueIds) ? fields.venueIds
      : (id ? (await pool.query('SELECT venue_id FROM announcement_venues WHERE announcement_id = $1', [id])).rows.map((l) => l.venue_id) : []);
    if (audience === 'selected_venues' && !venues.length) throw badRequest('Choisissez au moins un établissement.');

    return withTransaction(pool, async (client) => {
      let annonce;
      if (id) {
        annonce = (await client.query(
          `UPDATE announcements SET title=$2, body=$3, image_url=$4, audience=$5, status=$6,
                  published_at = $7::timestamptz, expires_at = $8::timestamptz, updated_at = now()
            WHERE id=$1 RETURNING *`,
          [id, titre, corps, imageUrl, audience, status, publishedAt || null, expiresAt == null ? null : String(expiresAt)])).rows[0];
        if (!annonce) throw notFound('Annonce introuvable.');
        if (fields && fields.venueIds !== undefined) await client.query('DELETE FROM announcement_venues WHERE announcement_id = $1', [id]);
      } else {
        annonce = (await client.query(
          `INSERT INTO announcements (title, body, image_url, audience, status, published_at, expires_at, created_by)
            VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::timestamptz,$7::timestamptz,$8::uuid) RETURNING *`,
          [titre, corps, imageUrl, audience, status, publishedAt || null, expiresAt == null ? null : String(expiresAt), actor.userId])).rows[0];
      }
      if (audience === 'selected_venues') {
        for (const venueId of venues) {
          await client.query(
            `INSERT INTO announcement_venues (announcement_id, venue_id)
             SELECT $1, id FROM venues WHERE id = $2 AND deleted_at IS NULL
             ON CONFLICT DO NOTHING`, [annonce.id, venueId]);
        }
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,$4,'announcement',$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''),
          id ? 'announcement.updated' : 'announcement.created', annonce.id,
          `Annonce « ${titre} » ${status === 'published' ? 'publiée' : 'enregistrée'} (public : ${audience}).`, requestId]);
      return annonce;
    });
  }

  async function publish(id, { actor, requestId = '' }) {
    const { rows } = await pool.query(
      `UPDATE announcements SET status='published', published_at=COALESCE(published_at, now()), updated_at=now()
        WHERE id=$1 RETURNING id, title, expires_at`, [id]);
    if (!rows.length) throw notFound('Annonce introuvable.');
    if (rows[0].expires_at && new Date(rows[0].expires_at) <= new Date()) throw conflict('Cette annonce est déjà expirée.', 'ANNOUNCEMENT_EXPIRED');
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
       VALUES ($1,$2,$3,'announcement.published','announcement',$4,$5,$6)`,
      [actor.userId, actor.displayName, (actor.roles || []).join(''), id, `Annonce « ${rows[0].title} » publiée.`, requestId]);
    return rows[0];
  }

  async function archive(id, { actor, requestId = '' }) {
    const { rows } = await pool.query(
      `UPDATE announcements SET status='archived', updated_at=now() WHERE id=$1 RETURNING id, title`, [id]);
    if (!rows.length) throw notFound('Annonce introuvable.');
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
       VALUES ($1,$2,$3,'announcement.archived','announcement',$4,$5,$6)`,
      [actor.userId, actor.displayName, (actor.roles || []).join(''), id, `Annonce « ${rows[0].title} » archivée.`, requestId]);
    return rows[0];
  }

  /** Annonces destinées à un utilisateur donné (commerçants et gestionnaires). */
  async function forUser(userId) {
    const { rows } = await pool.query(
      `SELECT a.id, a.title, a.body, a.image_url, a.published_at, a.expires_at,
              (ar.user_id IS NOT NULL) AS read
         FROM announcements a
         LEFT JOIN announcement_reads ar ON ar.announcement_id = a.id AND ar.user_id = $1
        WHERE a.status = 'published' AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (
            (a.audience = 'merchants' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = $1 AND r.role_code = 'merchant'))
            OR (a.audience = 'managers' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = $1 AND r.role_code = 'platform_manager'))
            OR (a.audience = 'selected_venues' AND EXISTS (
                  SELECT 1 FROM announcement_venues av JOIN venues v ON v.id = av.venue_id
                   WHERE av.announcement_id = a.id AND v.owner_id = $1))
          )
        ORDER BY a.published_at DESC NULLS LAST LIMIT 20`, [userId]);
    return rows;
  }

  async function markRead(id, userId) {
    await pool.query('INSERT INTO announcement_reads (announcement_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, userId]);
    return { ok: true };
  }

  return { list, detail, save, publish, archive, forUser, markRead };
}

module.exports = { createAnnouncementService };
