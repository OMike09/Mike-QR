'use strict';

// Annonces persistantes et ciblées : rôles ou établissements, programmation, campagnes,
// pause/archivage, prévisualisation côté interface et accusés de lecture durables.

const crypto = require('crypto');
const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const AUDIENCES = new Set(['merchants', 'managers', 'selected_venues', 'roles']);
const STATUTS = new Set(['draft', 'published', 'paused', 'archived']);
const FORMATS = new Set(['text', 'image', 'video', 'link']);
const ROLES_CIBLES = new Set(['merchant', 'platform_manager', 'venue_manager', 'waiter', 'waitress']);

const propreUrl = (valeur, { local = true } = {}) => {
  const url = String(valeur || '').trim();
  if (!url) return '';
  const expression = local ? /^(https:\/\/|\/)/i : /^https:\/\//i;
  if (!expression.test(url) || url.startsWith('//') || /[\r\n]/.test(url)) {
    throw badRequest('Les médias et liens doivent être une URL https ou un chemin local sûr.');
  }
  return url.slice(0, 2000);
};

function createAnnouncementService({ pool }) {
  async function list({ status = 'all', search = '', campaignId = '' } = {}) {
    const { rows } = await pool.query(
      `SELECT a.id, a.title, a.body, a.image_url, a.video_url, a.link_url, a.cta_label,
              a.content_format, a.audience, a.status, a.published_at, a.expires_at, a.campaign_id,
              c.name AS campaign_name, a.created_at, u.display_name AS author,
              (SELECT count(*)::int FROM announcement_venues av
                WHERE av.announcement_id = a.id AND av.removed_at IS NULL) AS venue_count,
              (SELECT count(*)::int FROM announcement_roles ar
                WHERE ar.announcement_id = a.id AND ar.removed_at IS NULL) AS role_count,
              ((SELECT count(*)::int FROM announcement_reads ar WHERE ar.announcement_id = a.id)
               + (SELECT count(*)::int FROM announcement_guest_reads gr WHERE gr.announcement_id = a.id)) AS read_count,
              (a.expires_at IS NOT NULL AND a.expires_at <= now()) AS expired,
              (a.status = 'published' AND a.published_at > now()) AS scheduled
         FROM announcements a
         LEFT JOIN users u ON u.id = a.created_by
         LEFT JOIN announcement_campaigns c ON c.id = a.campaign_id
        WHERE ($1 = 'all' OR a.status = $1)
          AND ($2 = '' OR a.title ILIKE '%' || $2 || '%' OR a.body ILIKE '%' || $2 || '%')
          AND (NULLIF($3, '') IS NULL OR a.campaign_id = NULLIF($3, '')::uuid)
        ORDER BY a.created_at DESC LIMIT 200`, [status, String(search || '').trim(), campaignId || '']);
    return rows;
  }

  async function campagneList() {
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.description, c.status, c.created_at, c.updated_at,
              count(DISTINCT a.id)::int AS announcement_count,
              (SELECT count(*)::int FROM announcement_reads r JOIN announcements ar ON ar.id = r.announcement_id
                WHERE ar.campaign_id = c.id)
              + (SELECT count(*)::int FROM announcement_guest_reads gr JOIN announcements ag ON ag.id = gr.announcement_id
                WHERE ag.campaign_id = c.id) AS read_count
         FROM announcement_campaigns c LEFT JOIN announcements a ON a.campaign_id = c.id
        GROUP BY c.id ORDER BY c.created_at DESC LIMIT 100`);
    return rows;
  }

  async function saveCampaign({ id = null, fields = {}, actor, requestId = '' }) {
    const name = String(fields.name || '').trim().replace(/\s+/g, ' ');
    const description = String(fields.description || '').trim().slice(0, 1000);
    const status = String(fields.status || 'active');
    if (name.length < 3 || name.length > 160) throw badRequest('Le nom de la campagne doit faire entre 3 et 160 caractères.');
    if (!['active', 'paused', 'archived'].includes(status)) throw badRequest('Statut de campagne invalide.');
    return withTransaction(pool, async (client) => {
      const ligne = id
        ? (await client.query(
          `UPDATE announcement_campaigns SET name=$2, description=$3, status=$4, updated_at=now()
            WHERE id=$1 RETURNING *`, [id, name, description, status])).rows[0]
        : (await client.query(
          `INSERT INTO announcement_campaigns (name, description, status, created_by)
           VALUES ($1,$2,$3,$4) RETURNING *`, [name, description, status, actor.userId])).rows[0];
      if (!ligne) throw notFound('Campagne introuvable.');
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,$4,'announcement_campaign',$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), id ? 'announcement.campaign_updated' : 'announcement.campaign_created',
          ligne.id, `Campagne « ${name} » ${status === 'active' ? 'enregistrée' : status}.`, requestId]);
      return ligne;
    });
  }

  async function campaignStats(id) {
    const { rows: campagne } = await pool.query('SELECT id, name, status FROM announcement_campaigns WHERE id=$1', [id]);
    if (!campagne.length) throw notFound('Campagne introuvable.');
    const { rows: totaux } = await pool.query(
      `SELECT count(*)::int AS announcements,
              COALESCE(sum((SELECT count(*) FROM announcement_reads r WHERE r.announcement_id=a.id)
                 + (SELECT count(*) FROM announcement_guest_reads g WHERE g.announcement_id=a.id)),0)::int AS reads,
              count(*) FILTER (WHERE status='published' AND published_at <= now())::int AS live,
              max(published_at) AS last_published_at
         FROM announcements a WHERE campaign_id=$1`, [id]);
    return { campaign: campagne[0], ...totaux[0] };
  }

  async function detail(id) {
    const { rows } = await pool.query(
      `SELECT a.*, u.display_name AS author, c.name AS campaign_name
         FROM announcements a LEFT JOIN users u ON u.id = a.created_by
         LEFT JOIN announcement_campaigns c ON c.id = a.campaign_id WHERE a.id = $1`, [id]);
    if (!rows.length) throw notFound('Annonce introuvable.');
    const [venues, roleRows, readers, accountReadCount, guestCount] = await Promise.all([
      pool.query(
        `SELECT v.id, v.name FROM announcement_venues av JOIN venues v ON v.id = av.venue_id
          WHERE av.announcement_id = $1 AND av.removed_at IS NULL ORDER BY v.name`, [id]),
      pool.query(
        `SELECT r.code, r.label FROM announcement_roles ar JOIN roles r ON r.code = ar.role_code
          WHERE ar.announcement_id = $1 AND ar.removed_at IS NULL ORDER BY r.label`, [id]),
      pool.query(
        `SELECT u.display_name, ar.read_at FROM announcement_reads ar JOIN users u ON u.id = ar.user_id
          WHERE ar.announcement_id = $1 ORDER BY ar.read_at DESC LIMIT 200`, [id]),
      pool.query('SELECT count(*)::int AS n FROM announcement_reads WHERE announcement_id=$1', [id]),
      pool.query('SELECT count(*)::int AS n FROM announcement_guest_reads WHERE announcement_id=$1', [id]),
    ]);
    const annonce = rows[0];
    const lieux = venues.rows;
    const roles = roleRows.rows;
    const cible = await audienceSize({ audience: annonce.audience, venues: lieux.map((v) => v.id), roles: roles.map((r) => r.code) });
    const reads = Number(accountReadCount.rows[0].n) + Number(guestCount.rows[0].n);
    return { ...annonce, venues: lieux, roles, readers: readers.rows,
      guest_read_count: Number(guestCount.rows[0].n), read_count: reads,
      audience_size: cible, read_rate: cible ? Math.min(100, Math.round(reads * 100 / cible)) : 0 };
  }

  async function audienceSize({ audience, venues = [], roles = [] }) {
    if (audience === 'merchants' || audience === 'managers') {
      const role = audience === 'merchants' ? 'merchant' : 'platform_manager';
      const { rows } = await pool.query(
        `SELECT count(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id=u.id
          WHERE ur.role_code=$1 AND u.deleted_at IS NULL AND u.status IN ('active','activated')`, [role]);
      return rows[0].n;
    }
    if (audience === 'roles') {
      if (!roles.length) return 0;
      const { rows } = await pool.query(
        `SELECT count(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id=u.id
          WHERE ur.role_code=ANY($1::text[]) AND u.deleted_at IS NULL AND u.status IN ('active','activated')`, [roles]);
      return rows[0].n;
    }
    if (!venues.length) return 0;
    const { rows } = await pool.query(
      `SELECT count(DISTINCT u.id)::int AS n FROM users u
        WHERE u.deleted_at IS NULL AND u.status IN ('active','activated')
          AND (EXISTS (SELECT 1 FROM venues v WHERE v.id=ANY($1::uuid[]) AND v.owner_id=u.id AND v.deleted_at IS NULL)
               OR EXISTS (SELECT 1 FROM venue_members vm WHERE vm.venue_id=ANY($1::uuid[]) AND vm.user_id=u.id AND vm.status='active'))`, [venues]);
    return rows[0].n;
  }

  async function save({ id = null, fields, actor, requestId = '' }) {
    let existante = null;
    if (id) {
      const { rows } = await pool.query('SELECT * FROM announcements WHERE id = $1', [id]);
      if (!rows.length) throw notFound('Annonce introuvable.');
      existante = rows[0];
    }
    const titre = String(fields?.title ?? existante?.title ?? '').trim();
    const corps = String(fields?.body ?? existante?.body ?? '').trim();
    if (titre.length < 3) throw badRequest('Le titre est obligatoire (3 caractères minimum).');
    if (corps.length < 3) throw badRequest('Le contenu est obligatoire.');
    const audience = String(fields?.audience || existante?.audience || 'merchants');
    if (!AUDIENCES.has(audience)) throw badRequest('Public concerné invalide.');
    const status = String(fields?.status || existante?.status || 'draft');
    if (!STATUTS.has(status)) throw badRequest('Statut invalide.');
    const contentFormat = String(fields?.contentFormat || fields?.content_format || existante?.content_format || 'text');
    if (!FORMATS.has(contentFormat)) throw badRequest('Format d’annonce invalide.');
    const imageUrl = propreUrl(fields?.imageUrl ?? existante?.image_url ?? '');
    const videoUrl = propreUrl(fields?.videoUrl ?? existante?.video_url ?? '', { local: false });
    const linkUrl = propreUrl(fields?.linkUrl ?? existante?.link_url ?? '');
    const ctaLabel = String(fields?.ctaLabel ?? existante?.cta_label ?? '').trim().slice(0, 160);
    if (contentFormat === 'image' && !imageUrl) throw badRequest('Ajoutez une image pour ce format.');
    if (contentFormat === 'video' && !videoUrl) throw badRequest('Ajoutez une URL vidéo HTTPS pour ce format.');
    if (contentFormat === 'link' && !linkUrl) throw badRequest('Ajoutez un lien HTTPS ou un chemin local pour ce format.');
    const campaignId = fields?.campaignId !== undefined ? String(fields.campaignId || '')
      : String(existante?.campaign_id || '');
    if (campaignId) {
      const { rowCount } = await pool.query("SELECT 1 FROM announcement_campaigns WHERE id=$1 AND status <> 'archived'", [campaignId]);
      if (!rowCount) throw badRequest('Campagne introuvable ou archivée.');
    }

    let publishedAt = existante?.published_at || null;
    if (status === 'published') {
      if (fields?.publishedAt === undefined) publishedAt = publishedAt || new Date().toISOString();
      else if (fields.publishedAt === null || fields.publishedAt === '') publishedAt = new Date().toISOString();
      else publishedAt = dateValide(fields.publishedAt, 'Date de publication invalide.');
    } else if (fields?.publishedAt !== undefined && fields.publishedAt) {
      publishedAt = dateValide(fields.publishedAt, 'Date de publication invalide.');
    }
    const expiresAt = fields?.expiresAt === undefined
      ? (existante?.expires_at || null)
      : (fields.expiresAt ? dateValide(fields.expiresAt, 'Date d’expiration invalide.') : null);
    if (expiresAt && publishedAt && new Date(expiresAt) <= new Date(publishedAt)) {
      throw badRequest('La date d’expiration doit être postérieure à la publication.');
    }

    const audienceChange = !existante || audience !== existante.audience;
    const previousVenues = id ? (await pool.query(
      'SELECT venue_id FROM announcement_venues WHERE announcement_id=$1 AND removed_at IS NULL', [id])).rows.map((r) => r.venue_id) : [];
    const previousRoles = id ? (await pool.query(
      'SELECT role_code FROM announcement_roles WHERE announcement_id=$1 AND removed_at IS NULL', [id])).rows.map((r) => r.role_code) : [];
    const venueIds = audience === 'selected_venues'
      ? uniqueIds(fields?.venueIds !== undefined ? fields.venueIds : (audienceChange ? [] : previousVenues)) : [];
    const roleCodes = audience === 'roles'
      ? [...new Set((fields?.roleCodes !== undefined ? fields.roleCodes : (audienceChange ? [] : previousRoles)).map(String))] : [];
    if (audience === 'selected_venues' && !venueIds.length) throw badRequest('Choisissez au moins un établissement.');
    if (audience === 'roles' && !roleCodes.length) throw badRequest('Choisissez au moins un rôle destinataire.');

    if (venueIds.length) {
      const { rows } = await pool.query('SELECT id FROM venues WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL', [venueIds]);
      if (rows.length !== venueIds.length) throw badRequest('Un établissement sélectionné n’existe plus ou n’est pas accessible.');
    }
    if (roleCodes.length) {
      const invalides = roleCodes.filter((r) => !ROLES_CIBLES.has(r));
      if (invalides.length) throw badRequest(`Rôle destinataire non autorisé : ${invalides.join(', ')}.`);
      const { rows } = await pool.query('SELECT code FROM roles WHERE code=ANY($1::text[])', [roleCodes]);
      if (rows.length !== roleCodes.length) throw badRequest('Un des rôles destinataires est inconnu.');
    }

    return withTransaction(pool, async (client) => {
      let annonce;
      if (id) {
        annonce = (await client.query(
          `UPDATE announcements SET title=$2, body=$3, image_url=$4, audience=$5, status=$6,
                  published_at=$7::timestamptz, expires_at=$8::timestamptz, campaign_id=$9::uuid,
                  content_format=$10, video_url=$11, link_url=$12, cta_label=$13, updated_at=now()
            WHERE id=$1 RETURNING *`,
          [id, titre, corps, imageUrl, audience, status, publishedAt, expiresAt, campaignId || null,
            contentFormat, videoUrl, linkUrl, ctaLabel])).rows[0];
        if (!annonce) throw notFound('Annonce introuvable.');
      } else {
        annonce = (await client.query(
          `INSERT INTO announcements (title, body, image_url, audience, status, published_at, expires_at,
                                      created_by, campaign_id, content_format, video_url, link_url, cta_label)
           VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7::timestamptz,$8,$9::uuid,$10,$11,$12,$13) RETURNING *`,
          [titre, corps, imageUrl, audience, status, publishedAt, expiresAt, actor.userId, campaignId || null,
            contentFormat, videoUrl, linkUrl, ctaLabel])).rows[0];
      }

      // Les anciennes associations sont historisées par `removed_at`, jamais supprimées.
      if (id) {
        await client.query('UPDATE announcement_venues SET removed_at=now() WHERE announcement_id=$1 AND removed_at IS NULL', [id]);
        await client.query('UPDATE announcement_roles SET removed_at=now() WHERE announcement_id=$1 AND removed_at IS NULL', [id]);
      }
      for (const venueId of venueIds) {
        await client.query(
          `INSERT INTO announcement_venues (announcement_id, venue_id)
           VALUES ($1,$2) ON CONFLICT (announcement_id, venue_id) DO UPDATE SET removed_at=NULL`, [annonce.id, venueId]);
      }
      for (const roleCode of roleCodes) {
        await client.query(
          `INSERT INTO announcement_roles (announcement_id, role_code)
           VALUES ($1,$2) ON CONFLICT (announcement_id, role_code) DO UPDATE SET removed_at=NULL`, [annonce.id, roleCode]);
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,$4,'announcement',$5,$6,$7)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''),
          id ? 'announcement.updated' : 'announcement.created', annonce.id,
          `Annonce « ${titre} » ${status === 'published' ? 'programmée ou publiée' : 'enregistrée'} (public : ${audience}).`, requestId]);
      return annonce;
    });
  }

  async function publish(id, { actor, requestId = '' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE announcements SET status='published', published_at=now(), updated_at=now()
          WHERE id=$1 AND (expires_at IS NULL OR expires_at > now()) RETURNING id, title`, [id]);
      if (!rows.length) {
        const { rowCount } = await client.query('SELECT 1 FROM announcements WHERE id=$1', [id]);
        if (!rowCount) throw notFound('Annonce introuvable.');
        throw conflict('Cette annonce est expirée : modifiez son expiration avant de la publier.', 'ANNOUNCEMENT_EXPIRED');
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'announcement.published','announcement',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), id, `Annonce « ${rows[0].title} » publiée immédiatement.`, requestId]);
      return rows[0];
    });
  }

  async function pause(id, { actor, requestId = '' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE announcements SET status='paused', updated_at=now()
          WHERE id=$1 AND status <> 'archived' RETURNING id, title`, [id]);
      if (!rows.length) {
        const { rowCount } = await client.query('SELECT 1 FROM announcements WHERE id=$1', [id]);
        if (!rowCount) throw notFound('Annonce introuvable.');
        throw conflict('Une annonce archivée ne peut pas être mise en pause.', 'ANNOUNCEMENT_ARCHIVED');
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'announcement.paused','announcement',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), id, `Annonce « ${rows[0].title} » mise en pause.`, requestId]);
      return rows[0];
    });
  }

  async function archive(id, { actor, requestId = '' }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE announcements SET status='archived', updated_at=now() WHERE id=$1 RETURNING id, title`, [id]);
      if (!rows.length) throw notFound('Annonce introuvable.');
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
         VALUES ($1,$2,$3,'announcement.archived','announcement',$4,$5,$6)`,
        [actor.userId, actor.displayName, (actor.roles || []).join(''), id, `Annonce « ${rows[0].title} » archivée.`, requestId]);
      return rows[0];
    });
  }

  async function forUser(userId) {
    const { rows } = await pool.query(
      `SELECT a.id, a.title, a.body, a.image_url, a.video_url, a.link_url, a.cta_label,
              a.content_format, a.published_at, a.expires_at, a.campaign_id,
              (ar.user_id IS NOT NULL) AS read
         FROM announcements a
         LEFT JOIN announcement_reads ar ON ar.announcement_id=a.id AND ar.user_id=$1
         LEFT JOIN announcement_campaigns c ON c.id=a.campaign_id
        WHERE a.status='published' AND a.published_at <= now()
          AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (a.campaign_id IS NULL OR c.status='active')
          AND (
            (a.audience='merchants' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=$1 AND r.role_code='merchant'))
            OR (a.audience='managers' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=$1 AND r.role_code='platform_manager'))
            OR (a.audience='selected_venues' AND EXISTS (
                  SELECT 1 FROM announcement_venues av JOIN venues v ON v.id=av.venue_id AND v.deleted_at IS NULL
                   WHERE av.announcement_id=a.id AND av.removed_at IS NULL
                     AND (v.owner_id=$1 OR EXISTS (SELECT 1 FROM venue_members vm WHERE vm.venue_id=v.id AND vm.user_id=$1 AND vm.status='active'))))
            OR (a.audience='roles' AND EXISTS (
                  SELECT 1 FROM announcement_roles ar2 JOIN user_roles ur ON ur.role_code=ar2.role_code
                   WHERE ar2.announcement_id=a.id AND ar2.removed_at IS NULL AND ur.user_id=$1))
          )
        ORDER BY a.published_at DESC NULLS LAST LIMIT 50`, [userId]);
    return rows;
  }

  async function markRead(id, userId) {
    const { rows } = await pool.query(
      `INSERT INTO announcement_reads (announcement_id,user_id)
       SELECT a.id,$2::identifiant FROM announcements a LEFT JOIN announcement_campaigns c ON c.id=a.campaign_id
        WHERE a.id=$1 AND a.status='published' AND a.published_at <= now()
          AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (a.campaign_id IS NULL OR c.status='active')
          AND (
            (a.audience='merchants' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=$2::identifiant AND r.role_code='merchant'))
            OR (a.audience='managers' AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=$2::identifiant AND r.role_code='platform_manager'))
            OR (a.audience='selected_venues' AND EXISTS (
                  SELECT 1 FROM announcement_venues av JOIN venues v ON v.id=av.venue_id AND v.deleted_at IS NULL
                   WHERE av.announcement_id=a.id AND av.removed_at IS NULL
                     AND (v.owner_id=$2::identifiant OR EXISTS (SELECT 1 FROM venue_members vm WHERE vm.venue_id=v.id AND vm.user_id=$2::identifiant AND vm.status='active'))))
            OR (a.audience='roles' AND EXISTS (
                  SELECT 1 FROM announcement_roles ar JOIN user_roles ur ON ur.role_code=ar.role_code
                   WHERE ar.announcement_id=a.id AND ar.removed_at IS NULL AND ur.user_id=$2::identifiant))
          )
       ON CONFLICT DO NOTHING RETURNING announcement_id`, [id, userId]);
    if (!rows.length) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM announcement_reads r JOIN announcements a ON a.id=r.announcement_id
          WHERE r.announcement_id=$1 AND r.user_id=$2::identifiant`, [id, userId]);
      if (!rowCount) throw notFound('Annonce introuvable ou non destinée à ce compte.');
    }
    return { ok: true, readAt: new Date().toISOString() };
  }

  async function markGuestRead(id, venueId, visitorKey) {
    const visitorHash = crypto.createHash('sha256').update(String(visitorKey)).digest('hex');
    const { rows } = await pool.query(
      `INSERT INTO announcement_guest_reads (announcement_id,venue_id,visitor_hash)
       SELECT a.id,$2::identifiant,$3::char(64) FROM announcements a
       LEFT JOIN announcement_campaigns c ON c.id=a.campaign_id
       WHERE a.id=$1 AND a.status='published' AND a.published_at <= now()
         AND (a.expires_at IS NULL OR a.expires_at > now())
         AND (a.campaign_id IS NULL OR c.status='active')
         AND (a.audience='merchants' OR (a.audience='selected_venues' AND EXISTS (
           SELECT 1 FROM announcement_venues av WHERE av.announcement_id=a.id AND av.venue_id=$2::identifiant AND av.removed_at IS NULL)))
       ON CONFLICT DO NOTHING RETURNING announcement_id`, [id, venueId, visitorHash]);
    if (!rows.length) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM announcement_guest_reads g JOIN announcements a ON a.id=g.announcement_id
          WHERE g.announcement_id=$1 AND g.venue_id=$2::identifiant AND g.visitor_hash=$3::char(64)`, [id, venueId, visitorHash]);
      if (!rowCount) throw notFound('Annonce introuvable pour cet établissement.');
    }
    return { ok: true };
  }

  async function stats(id) {
    const annonce = await detail(id);
    return { id, title: annonce.title, status: annonce.status, audience_size: annonce.audience_size,
      reads: annonce.read_count, guest_reads: annonce.guest_read_count, read_rate: annonce.read_rate,
      readers: annonce.readers };
  }

  return { list, detail, save, publish, pause, archive, forUser, markRead, markGuestRead,
    campagneList, saveCampaign, campaignStats, stats, audienceSize, ROLES_CIBLES };
}

function dateValide(valeur, message) {
  const date = new Date(valeur);
  if (Number.isNaN(date.getTime())) throw badRequest(message);
  return date.toISOString();
}
function uniqueIds(valeurs) {
  if (!Array.isArray(valeurs)) throw badRequest('Une liste d’établissements est attendue.');
  return [...new Set(valeurs.map((v) => String(v).trim()).filter(Boolean))];
}

module.exports = { createAnnouncementService, AUDIENCES, STATUTS, FORMATS };
